const {test}=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {handleJobsApi}=require('../server/jobs/api.cjs');
async function call({method='GET',url='/api/job-imports',token,fetchImpl}){
 const req=Readable.from([]);Object.assign(req,{url,method,headers:token?{authorization:'Bearer '+token}:{}});
 let code,body;const res={writeHead(c){code=c;return res;},end(text){body=JSON.parse(text);}};
 await handleJobsApi(req,res,{fetchImpl});return {code,body};
}

test('publication status requires both gates; disabled server never invokes publish',async()=>{
 const names=['SUPABASE_URL','SUPABASE_ANON_KEY','JOBS_PUBLISH_ENABLED'];const old=Object.fromEntries(names.map(n=>[n,process.env[n]]));
 Object.assign(process.env,{SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'test'});
 try{for(const server of [false,true])for(const database of [false,true]){
  process.env.JOBS_PUBLISH_ENABLED=String(server);let writes=0;
  const fetchImpl=async url=>{switch(url.pathname){
   case '/auth/v1/user':return Response.json({id:'admin'});
   case '/rest/v1/rpc/is_admin':return Response.json(true);
   case '/rest/v1/job_import_runs':return Response.json([]);
   case '/rest/v1/rpc/job_import_publication_enabled':return Response.json(database);
   case '/rest/v1/rpc/publish_job_import':writes++;return Response.json({});
   default:assert.fail(url.pathname);
  }};
  const status=await call({token:'admin',fetchImpl});assert.equal(status.body.publishingEnabled,server&&database);assert.equal(writes,0);
  if(!server){assert.equal((await call({token:'admin',method:'POST',url:'/api/job-imports/publish',fetchImpl})).code,409);assert.equal(writes,0);}
 }}finally{for(const n of names){if(old[n]===undefined)delete process.env[n];else process.env[n]=old[n];}}
});
test('API rejects unauthenticated and non-admin sessions before provider access, without leaking secrets',async()=>{
 assert.equal((await call({fetchImpl:()=>assert.fail('must not fetch')})).code,401);
 const old={url:process.env.SUPABASE_URL,key:process.env.SUPABASE_ANON_KEY};process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_ANON_KEY='public-test';
 try{
  const visited=[];const result=await call({token:'private-user-token',fetchImpl:async url=>{visited.push(url.pathname);return Response.json(url.pathname==='/auth/v1/user'?{id:'student',user_metadata:{role:'Admin'}}:false);}});
  assert.equal(result.code,403);assert.deepEqual(visited,['/auth/v1/user','/rest/v1/rpc/is_admin']);assert.ok(!JSON.stringify(result).includes('private-user-token'));
  const failure=await call({token:'test',fetchImpl:async()=>{throw new Error('secret-header-dump');}});assert.equal(failure.body.error,'database_unavailable');
 }finally{if(old.url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=old.url;if(old.key===undefined)delete process.env.SUPABASE_ANON_KEY;else process.env.SUPABASE_ANON_KEY=old.key;}
});

test('preview accepts empty void RPC responses and persists the provider result once',async()=>{
 const names=['SUPABASE_URL','SUPABASE_ANON_KEY','JSEARCH_API_KEY'];
 const old=Object.fromEntries(names.map(n=>[n,process.env[n]]));
 Object.assign(process.env,{SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'public-test',JSEARCH_API_KEY:'private-test'});
 try{
  for(const records of [[],[require('./fixtures/job-api.cjs').base]]){
   let reserved=0,providerCalls=0;const finishes=[];
   const result=await call({method:'POST',url:'/api/job-imports/preview',token:'admin-test',fetchImpl:async(url,options)=>{
    if(url.hostname==='api.openwebninja.com'){providerCalls++;assert.equal(reserved,providerCalls);return Response.json({status:'OK',data:{jobs:records,cursor:null}});}
    switch(url.pathname){
     case '/auth/v1/user':return Response.json({id:'admin'});
     case '/rest/v1/rpc/is_admin':return Response.json(true);
     case '/rest/v1/skills':return Response.json(require('./fixtures/job-api.cjs').catalogue);
     case '/rest/v1/job_postings':return Response.json([]);
     case '/rest/v1/rpc/start_job_import':return Response.json(1);
     case '/rest/v1/rpc/reserve_job_import_request':reserved++;return new Response(null,{status:204});
     case '/rest/v1/rpc/finish_job_import':finishes.push(JSON.parse(options.body));return new Response(null,{status:204});
     default:assert.fail('Unexpected request: '+url.pathname);
    }
   }});
   assert.equal(result.code,200);assert.equal(result.body.status,'completed');
   assert.ok(providerCalls>0);assert.equal(finishes.length,1);assert.equal(finishes[0].p_status,'completed');
   assert.equal(result.body.candidates.length>0,records.length>0);
  }
 }finally{for(const n of names){if(old[n]===undefined)delete process.env[n];else process.env[n]=old[n];}}
});
