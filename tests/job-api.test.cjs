const {test}=require('node:test'),assert=require('node:assert/strict');
const {normalize,classifyBatch,defaultConfig,extractSkills}=require('../server/jobs/eligibility.cjs');
const {searchJobs}=require('../server/jobs/provider.cjs');
const catalogue=[{skill_id:1,skill_name:'Python'},{skill_id:2,skill_name:'SQL'},{skill_id:3,skill_name:'Java'}];
const now=new Date('2026-12-01T00:00:00Z');
const raw={job_id:'synthetic-1',job_title:'Software Engineering Internship',employer_name:'Synthetic Employer',job_country:'MY',job_location:'Kuala Lumpur, Malaysia',job_employment_type:'INTERN',job_description:'Requirements:\nPython required.\nSQL preferred.\nDegree in computing required.',job_apply_link:'https://example.com/jobs/1',job_google_link:'https://example.com/source/1',job_apply_is_direct:true};
test('eligibility is independent of profile and does not invent experience, expiration or skill requirements',()=>{
 const c=normalize(raw,catalogue,defaultConfig,now);assert.equal(c.decision,'eligible');assert.equal(c.source.minimum_experience_years,null);assert.equal(c.job.deadline,null);
 assert.deepEqual(c.skills.map(s=>[s.skill_id,s.is_required]),[[1,true],[2,false]]);assert.ok(c.unassessed.some(x=>x.text.includes('Degree')));
 const unknown=normalize({...raw,job_description:'Help the team build Python applications.'},catalogue,defaultConfig,now);assert.equal(unknown.skills.length,0);assert.equal(unknown.decision,'eligible');
});
test('rejects seniority, incompatible experience, expired jobs and locations; ambiguity enters review',()=>{
 for(const [change,reason] of [[{job_title:'Senior Software Engineer'},'senior_or_management_role'],[{job_description:'Minimum 3 years of relevant experience required.'},'incompatible_required_experience'],[{job_country:'US'},'outside_supported_countries'],[{job_offer_expiration_datetime_utc:'2026-11-30'},'expired'],[{job_is_expired:true},'withdrawn']])assert.ok(normalize({...raw,...change},catalogue,defaultConfig,now).reasons.includes(reason),reason);
 for(const change of [{job_country:null},{job_employment_type:'CONTRACTOR',job_title:'Graduate Developer'},{job_description:'Minimum 2 years experience required.'},{job_description:'Minimum 5 years experience required. Fresh graduates welcome.'},{job_is_remote:true}])assert.equal(normalize({...raw,...change},catalogue,defaultConfig,now).decision,'review');
 assert.equal(normalize({...raw,job_title:'Business Management Trainee',job_employment_type:'FULLTIME'},catalogue,defaultConfig,now).decision,'eligible');
 const fractional=normalize({...raw,job_description:'Minimum 1.5 years experience required.'},catalogue,defaultConfig,now);assert.equal(fractional.source.minimum_experience_years,1.5);assert.equal(fractional.decision,'review');
});
test('does not promote responsibilities, alternatives, negation, provider enrichment or substrings to skills',()=>{
 assert.equal(extractSkills('Responsibilities:\nBuild Python services.\nBenefits:\nJava training.',catalogue).skills.length,0);
 for(const text of ['Requirements:\nPython or Java required.','Requirements:\nPython not required.','Requirements:\nJavaScript required.'])assert.equal(extractSkills(text,catalogue).skills.length,0);
 assert.equal(normalize({...raw,job_description:'Support the team.',required_technologies:['Python']},catalogue,defaultConfig,now).skills.length,0);
});
test('repeat identity updates API listings; preserves manual and legacy listings and shared careers pages',()=>{
 const c=normalize(raw,catalogue,defaultConfig,now);
 assert.equal(classifyBatch([raw],catalogue,[{...c.job,job_posting_id:7}],defaultConfig,now)[0].decision,'rejected');
 assert.equal(classifyBatch([raw],catalogue,[{...c.job,job_posting_id:7,external_metadata:c.source}],defaultConfig,now)[0].action,'update');
 assert.equal(classifyBatch([raw,raw],catalogue,[],defaultConfig,now)[1].decision,'rejected');
 assert.equal(classifyBatch([raw,{...raw,job_id:'second',job_title:'Business Graduate'}],catalogue,[],defaultConfig,now)[1].decision,'eligible');
});
const config={...defaultConfig,countries:[{code:'my',name:'Malaysia'}],queries:['software internship'],maxPages:3,maxRequestsPerRun:5};
const response=(jobs,cursor=null)=>new Response(JSON.stringify({status:'OK',data:{jobs,cursor}}),{status:200});
test('adapter paginates, counts each request, and distinguishes completed-empty from failures',async()=>{
 let credits=0,calls=0;
 const result=await searchJobs({key:'test-placeholder',config,reserve:async()=>credits++,fetchImpl:async url=>{calls++;assert.equal(url.searchParams.get('country'),'my');assert.equal(url.searchParams.get('num_pages'),'1');if(calls===2)assert.equal(url.searchParams.get('cursor'),'next');return calls===1?response([raw],'next'):response([]);}});
 assert.equal(result.status,'completed');assert.equal(result.records.length,1);assert.equal(credits,2);
 assert.equal((await searchJobs({key:'test',config,fetchImpl:async()=>response([])})).status,'completed');
 const bad=await searchJobs({key:'test',config,fetchImpl:async()=>new Response('{}')});assert.equal(bad.status,'failed');assert.equal(bad.error,'malformed_provider_response');
 const oversized=await searchJobs({key:'test',config,fetchImpl:async()=>new Response('x'.repeat(2_000_001))});assert.equal(oversized.status,'failed');assert.equal(oversized.error,'malformed_provider_response');
});
test('rate limits, outage retries, malformed records, looping cursors and budgets are bounded',async()=>{
 let waits=[],calls=0;
 const retry=await searchJobs({key:'test',config,wait:async ms=>waits.push(ms),fetchImpl:async()=>++calls===1?new Response('',{status:429,headers:{'retry-after':'1'}}):response([])});
 assert.equal(retry.status,'completed');assert.deepEqual(waits,[1000]);
 const outage=await searchJobs({key:'test',config,wait:async()=>{},fetchImpl:async()=>{throw new Error('SECRET_PROVIDER_ERROR');}});assert.equal(outage.requests,3);assert.equal(outage.status,'failed');assert.ok(!JSON.stringify(outage).includes('SECRET'));
 const loop=await searchJobs({key:'test',config,fetchImpl:async()=>response([raw],'repeat')});assert.equal(loop.status,'partial');assert.equal(loop.error,'repeated_provider_cursor');
 const budget=await searchJobs({key:'test',config:{...config,maxRequestsPerRun:1},fetchImpl:async()=>response([raw],'next')});assert.equal(budget.status,'partial');
 assert.equal((await searchJobs({key:'test',config,fetchImpl:async()=>new Response('',{status:429,headers:{'retry-after':'120'}})})).error,'provider_retry_later');
});
module.exports={raw,catalogue};
