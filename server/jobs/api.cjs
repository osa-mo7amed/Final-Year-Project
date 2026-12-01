'use strict';
const fs=require('node:fs');
const {searchJobs}=require('./provider.cjs');
const {classifyBatch,defaultConfig}=require('./eligibility.cjs');
function configuration() {
  const c=process.env.JOBS_CONFIG_PATH?JSON.parse(fs.readFileSync(process.env.JOBS_CONFIG_PATH,'utf8')):structuredClone(defaultConfig);
  if(!Array.isArray(c.countries)||!c.countries.length||c.countries.length>5||!c.countries.every(x=>/^[a-z]{2}$/.test(x.code)&&/^[a-zA-Z ()-]{2,60}$/.test(x.name))||
    !Array.isArray(c.regions)||!c.regions.every(x=>typeof x==='string')||!Array.isArray(c.roleFamilies)||!c.roleFamilies.length||!c.roleFamilies.every(x=>['computing','engineering','business'].includes(x))||
    !Array.isArray(c.queries)||!c.queries.length||c.queries.length>10||!c.queries.every(x=>typeof x==='string'&&x.length<150)||
    !Number.isInteger(c.maxPages)||c.maxPages<1||c.maxPages>5||!Number.isInteger(c.maxRequestsPerRun)||c.maxRequestsPerRun<1||c.maxRequestsPerRun>10||
    !Number.isInteger(c.monthlyBudget)||c.monthlyBudget<1||c.monthlyBudget>150) throw new Error('invalid_server_configuration');
  return c;
}
function backend(token,fetchImpl=fetch) {
  const base=process.env.SUPABASE_URL,key=process.env.SUPABASE_ANON_KEY;
  if(!base||!key)throw new Error('missing_server_supabase_configuration');
  const url=new URL(base);
  if(url.protocol!=='https:' && !['localhost','127.0.0.1'].includes(url.hostname))throw new Error('invalid_supabase_url');
  return async (path,body)=>{
    let response;
    try {response=await fetchImpl(new URL(path,url),{method:body===undefined?'GET':'POST',headers:{apikey:key,Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:'error'});}catch{throw new Error('database_unavailable');}
    if(!response.ok)throw new Error(response.status===401||response.status===403?'not_authorized':'database_request_failed_check_migration');
    // PostgREST returns no body for SQL functions returning void (HTTP 204).
    if(response.status===204)return null;
    const text=await response.text();
    return text.trim()?JSON.parse(text):null;
  };
}
async function readBody(req) {
  let text='';for await(const chunk of req){text+=chunk;if(text.length>200000)throw new Error('request_too_large');}
  try{return JSON.parse(text||'{}');}catch{throw new Error('invalid_json');}
}
async function allRows(db,table,select) {
  const result=[];
  for(let offset=0;offset<100000;offset+=500){
    const rows=await db(`/rest/v1/${table}?select=${encodeURIComponent(select)}&order=${table==='skills'?'skill_id':'job_posting_id'}&offset=${offset}&limit=500`);
    if(!Array.isArray(rows))throw new Error('invalid_database_response');result.push(...rows);if(rows.length<500)return result;
  }
  throw new Error('database_scan_limit');
}
let busy=false;
async function handleJobsApi(req,res,{fetchImpl=fetch}={}) {
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(!pathname.startsWith('/api/job-imports'))return false;
  const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
  try {
    if(!['GET','POST'].includes(req.method)){send(405,{error:'method_not_allowed'});return true;}
    const token=req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if(!token){send(401,{error:'sign_in_required'});return true;}
    const db=backend(token,fetchImpl);
    const user=await db('/auth/v1/user');
    if(!user?.id || await db('/rest/v1/rpc/is_admin',{})!==true){send(403,{error:'administrator_required'});return true;}
    const config=configuration();
    if(req.method==='GET'&&pathname==='/api/job-imports'){
      const runs=await db('/rest/v1/job_import_runs?select=*&order=created_at.desc&limit=20');
      const serverPublishingEnabled=process.env.JOBS_PUBLISH_ENABLED==='true';
      const databasePublishingEnabled=await db('/rest/v1/rpc/job_import_publication_enabled',{})===true;
      send(200,{runs,config,keyConfigured:!!process.env.JSEARCH_API_KEY,serverPublishingEnabled,databasePublishingEnabled,publishingEnabled:serverPublishingEnabled&&databasePublishingEnabled});return true;
    }
    const detail=pathname.match(/^\/api\/job-imports\/([0-9]+)$/);
    if(req.method==='GET'&&detail){send(200,{candidates:await db(`/rest/v1/job_import_candidates?run_id=eq.${detail[1]}&order=candidate_id&limit=1000`)});return true;}
    const body=await readBody(req);
    if(pathname==='/api/job-imports/preview'&&req.method==='POST'){
      if(!process.env.JSEARCH_API_KEY){send(409,{error:'missing_api_key'});return true;}
      if(busy){send(409,{error:'import_already_running'});return true;}
      busy=true;
      try {
        const [catalogue,existing]=await Promise.all([allRows(db,'skills','skill_id,skill_name,category'),allRows(db,'job_postings','*')]);
        const runId=await db('/rest/v1/rpc/start_job_import',{p_config:config});
        try{
          const result=await searchJobs({key:process.env.JSEARCH_API_KEY,config,fetchImpl,reserve:()=>db('/rest/v1/rpc/reserve_job_import_request',{p_run_id:runId,p_limit:config.monthlyBudget})});
          const candidates=classifyBatch(result.records,catalogue,existing,config);
          if(candidates.some(c=>c.reasons.includes('malformed_record')||c.reasons.includes('missing_or_invalid_provider_id'))){result.status='partial';result.error='malformed_records';}
          await db('/rest/v1/rpc/finish_job_import',{p_run_id:runId,p_status:result.status,p_error:result.error,p_candidates:candidates});
          send(200,{run_id:runId,status:result.status,error:result.error,candidates});
        }catch{await db('/rest/v1/rpc/finish_job_import',{p_run_id:runId,p_status:'failed',p_error:'processing_failed',p_candidates:[]});throw new Error('processing_failed');}
      }finally{busy=false;}
      return true;
    }
    if(pathname==='/api/job-imports/review'&&req.method==='POST'){
      send(200,{result:await db('/rest/v1/rpc/review_job_import',{p_candidate_id:body.candidate_id,p_approve:body.approve===true,p_note:body.note||'',p_rights_confirmed:body.rights_confirmed===true,p_job:body.job||null,p_eligibility_resolved:body.eligibility_resolved===true})});return true;
    }
    if(pathname==='/api/job-imports/publish'&&req.method==='POST'){
      if(process.env.JOBS_PUBLISH_ENABLED!=='true'){send(409,{error:'publication_disabled_pending_deployment_review'});return true;}
      send(200,{result:await db('/rest/v1/rpc/publish_job_import',{p_run_id:body.run_id})});return true;
    }
    if(pathname==='/api/job-imports/expire'&&req.method==='POST'){
      if(process.env.JOBS_PUBLISH_ENABLED!=='true'){send(409,{error:'publication_disabled_pending_deployment_review'});return true;}
      send(200,{result:await db('/rest/v1/rpc/expire_imported_jobs',{})});return true;
    }
    send(404,{error:'not_found'});
  }catch(e){
    const allowed=/^(missing_server_supabase_configuration|invalid_server_configuration|database_unavailable|database_request_failed_check_migration|not_authorized|invalid_json|request_too_large|processing_failed)$/;
    send(e.message==='not_authorized'?403:503,{error:allowed.test(e.message)?e.message:'import_service_error'});
  }
  return true;
}
module.exports={handleJobsApi,configuration,backend,readBody};
