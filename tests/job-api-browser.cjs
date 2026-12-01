// Local mocked browser journeys. No provider calls or hosted mutations.
const fs=require('node:fs'),assert=require('node:assert/strict');
const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {fixture,catalogue}=require('./fixtures/job-api.cjs');
const config=require('../server/jobs/config.json');
function mockSDK(){
 const user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:'2026-01-01'};
 const skills=[{skill_id:1,skill_name:'Python',category:'Technical',is_required:true},{skill_id:2,skill_name:'SQL',category:'Technical',is_required:false}];
 const meta={provider:'jsearch',external_id:'fixture-1',publisher:'Example careers',application_url:'https://example.com/careers/intern',source_url:'https://example.com/careers/intern',application_is_direct:true,retrieved_at:new Date().toISOString(),unassessed:[{text:'Computing degree and six months availability',reason:'Not assessed'}]};
 const job={job_posting_id:1,title:'Software Engineering Internship',company:'Example Labs (synthetic)',location:'Kuala Lumpur, Malaysia',description:'A synthetic listing for local UI testing. Requirements: Python required. SQL preferred.',job_type:'Internship',status:'Active',deadline:null,match_score:50,matched_skills:[skills[0]],missing_skills:[skills[1]],explanation:'Compatibility 50/100. Required skills 1/1; preferred 0/1. Academic field unassessed. Not a hiring probability.',external_metadata:meta};
 window.__applicationWrites=0;
 const api={auth:{getSession:async()=>({data:{session:{user,access_token:'synthetic-admin-token'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({error:null})},
 from(table){let one=false;const q={select(){return q;},eq(){return q;},order(){return q;},single(){one=true;return q;},maybeSingle(){one=true;return q;},insert(){if(table==='applications')window.__applicationWrites++;return q;},then(resolve){
 let data=[];if(table==='users')data=[{...user,full_name:'Preview reviewer',role:location.pathname.startsWith('/admin')?'Admin':'Student',account_status:'Active'}];
 if(table==='profiles')data=[{profile_id:1,user_id:user.id,field_of_study:'Computer Science',career_interests:'software',profile_strength:70}];
 if(table==='profile_skills')data=[{skill_id:1,skills:skills[0]}];if(table==='skills')data=skills;if(table==='job_postings')data=[job];if(table==='saved_jobs')data=[{job_posting_id:1,job_postings:job,saved_at:new Date().toISOString()}];resolve({data:one?data[0]:data,error:null});}};return q;},
 async rpc(name){if(name==='get_job_sources')return {data:{1:meta},error:null};if(name==='calculate_recommendations_for_user')return {data:[job],error:null};return {data:null,error:null};}};
 window.supabase={createClient:()=>api};
}
(async()=>{
 const out='docs/evidence/job-publication';fs.mkdirSync(out,{recursive:true});const report=[];
 const server=require('node:child_process').spawn(process.execPath,['scripts/serve.cjs'],{env:{...process.env,PORT:'8089'},windowsHide:true});
 await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);server.once('exit',c=>reject(Error('Server exited '+c)));});
 let browser;
 try{browser=await playwright.chromium.launch({channel:'msedge',headless:true});for(const width of [1440,390]){
  const ctx=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'});
  await ctx.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'text/javascript',body:`(${mockSDK.toString()})()`}));
  await ctx.route('https://example.com/**',r=>r.fulfill({body:'Synthetic external employer page'}));
  const state=fixture();let mode='normal';let publishing=false,publishCalls=0;
  await ctx.route('**/api/job-imports**',async route=>{
   const url=new URL(route.request().url()),body=route.request().postDataJSON();let data;
   if(mode==='outage')return route.fulfill({status:503,json:{error:'database_unavailable'}});
   if(url.pathname.endsWith('/review')){const c=state.candidates.find(c=>c.candidate_id===body.candidate_id);c.review_status=body.approve?'approved':'rejected';c.rights_confirmed=body.rights_confirmed;c.eligibility_resolved=body.eligibility_resolved;c.review_note=body.note;c.payload.job=body.job;data={result:null};}
   else if(url.pathname.endsWith('/publish')){publishCalls++;for(const c of state.candidates)if(c.review_status==='approved')c.outcome='imported';data={result:{imported:1}};}
   else if(url.pathname.endsWith('/preview'))data={run_id:1,status:'completed'};
   else if(url.pathname.endsWith('/1'))data={candidates:mode==='empty'?[]:state.candidates};
   else data={config,keyConfigured:true,publishingEnabled:publishing,serverPublishingEnabled:publishing,databasePublishingEnabled:publishing,runs:[mode==='empty'?{...state.run,counts:{fetched:0,eligible:0,uncertain:0,rejected:0}}:state.run]};
   return route.fulfill({json:data});
  });
  for(const route of ['/admin/imports','/jobs','/dashboard','/skill-analysis?job_id=1','/profile']){
   const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto('http://127.0.0.1:8089'+route);
   if(route==='/admin/imports'){
    await page.locator('#preview-btn').click();await page.waitForSelector('.import-card');assert.equal(await page.locator('.import-card').count(),4);assert.equal(await page.locator('#publish-btn').isDisabled(),true);
    await page.selectOption('#decision-filter','review');assert.equal(await page.locator('.import-card').count(),1);
    const external=page.waitForEvent('popup');await page.getByRole('link',{name:'View original listing ↗',exact:true}).click();const destination=await external;assert.equal(new URL(destination.url()).hostname,'example.com');await destination.close();assert.equal(await page.evaluate(()=>window.__applicationWrites),0);
    await page.getByText('Edit job details',{exact:true}).click();await page.getByLabel('Job title',{exact:true}).fill('Graduate Business Analyst — reviewed');
    await page.locator('.import-card textarea').last().fill('Confirmed graduate eligibility with employer; two years is a preference.');for(const box of await page.locator('.import-card input[type=checkbox]').all())await box.check();await page.getByRole('button',{name:'Approve for publication'}).click();await page.waitForFunction(()=>document.querySelector('.import-badge').textContent.includes('Approved'));
    assert.equal(state.candidates[1].payload.job.title,'Graduate Business Analyst — reviewed');assert.equal(publishCalls,0);publishing=true;await page.reload();await page.selectOption('#run-selector','1');await page.waitForFunction(()=>!document.getElementById('publish-btn').disabled);assert.equal(publishCalls,0);await page.locator('#publish-btn').click();await page.waitForFunction(()=>document.getElementById('import-message').textContent.includes('Publication complete'));assert.equal(publishCalls,1);
    await page.selectOption('#decision-filter','all');
   }else if(route==='/dashboard'){
    await page.locator('.view-details-btn').first().click();assert.equal(await page.locator('#modal-apply-btn').innerText(),'Apply on employer website');
    const popup=page.waitForEvent('popup');await page.locator('#modal-apply-btn').click();await (await popup).close();assert.equal(await page.evaluate(()=>window.__applicationWrites),0);
   }else if(route.startsWith('/skill-analysis')){
    await page.waitForFunction(()=>!document.getElementById('analysis-results').hidden);assert.equal(await page.locator('#header-apply-btn').innerText(),'Apply on employer website');assert.match(await page.locator('#analysis-source-notice').innerText(),/Unassessed requirements/);
   }else if(route==='/jobs'){await page.waitForSelector('.job-card');assert.match(await page.locator('.job-card').first().innerText(),/External listing/);}
   else await page.waitForSelector('#saved-jobs-list .job-card');
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);const name=route.split('?')[0].replaceAll('/','-').slice(1);
   await page.evaluate(()=>{document.activeElement?.blur();window.scrollTo(0,0);});
   await page.screenshot({path:`${out}/${name}-${width}.png`,fullPage:true});report.push({route,width,overflow,errors});
   if(route==='/admin/imports'){
    mode='empty';await page.reload();await page.selectOption('#run-selector','1');await page.waitForFunction(()=>document.getElementById('run-status').textContent.includes('No suitable listings were found'));assert.match(await page.locator('#run-status').innerText(),/No suitable listings were found/);
    mode='outage';await page.reload();await page.waitForFunction(()=>document.getElementById('import-message').textContent.includes('could not reach the database'));mode='normal';
   }
   await page.close();
  }await ctx.close();
 }
 fs.writeFileSync(out+'/results.json',JSON.stringify({environment:'Local Microsoft Edge; synthetic API/Supabase fixtures; no live writes',checks:report},null,2));console.log(JSON.stringify(report,null,2));assert.equal(report.filter(x=>x.overflow||x.errors.length).length,0);
 }finally{await browser?.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
