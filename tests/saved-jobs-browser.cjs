// Local browser regression with mocked Supabase. No hosted database writes.
const {test}=require('node:test'),assert=require('node:assert/strict');
const playwright=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
function mockSDK() {
 const user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:'2026-01-01'};
 const jobs=[1,2,3].map(id=>({job_posting_id:id,title:`Saved test role ${id}`,company:'Example Company',location:'Kuala Lumpur',description:'Test description',job_type:'Internship',status:id===3?'Closed':'Active',deadline:null,match_score:null,matched_skills:[],missing_skills:[],explanation:'Insufficient requirements to assess.'}));
 const stored=()=>JSON.parse(localStorage.getItem('test-saves')||'[]');
 const api={auth:{getSession:async()=>({data:{session:{user}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
  from(table){let action='select',payload,filters=[],one=false;
   const q={select(){return q;},eq(k,v){filters.push([k,v]);return q;},order(){return q;},single(){one=true;return q;},maybeSingle(){one=true;return q;},insert(p){action='insert';payload=p;return q;},delete(){action='delete';return q;},then(resolve){
    let data=[],error=null;
    if(table==='users')data=[{...user,full_name:'Test Student',role:'Student',account_status:'Active'}];
    if(table==='profiles')data=[{profile_id:1,user_id:user.id,institution:'Test University',profile_strength:15}];
    if(table==='saved_jobs'){
     if(action==='select' && localStorage.getItem('fail-save-load')) {
      resolve({data:null,error:{code:'PGRST205',message:'Missing table'}}); return;
     }
     if(action!=='select' && window.failSave) error={message:'Network failure'};
     else if(action==='insert')localStorage.setItem('test-saves',JSON.stringify([...new Set([...stored(),payload.job_posting_id])]));
     else if(action==='delete')localStorage.setItem('test-saves',JSON.stringify(stored().filter(id=>id!==filters.find(([k])=>k==='job_posting_id')[1])));
     data=stored().map(id=>({job_posting_id:id,job_postings:jobs.find(j=>j.job_posting_id===id)}));
    }
    if(table==='applications' && action==='insert')window.applied=(window.applied||0)+1;
    resolve({data:one?data[0]:data,error});
   }};return q;
  },async rpc(){return {data:jobs.filter(j=>j.status==='Active'),error:null};}};
 window.supabase={createClient:()=>api};
}
test('save controls persist across pages; direct analysis uses saves; unavailable and failure states are safe',async()=>{
 const server=require('node:child_process').spawn(process.execPath,['scripts/serve.cjs'],{env:{...process.env,PORT:'8084'},windowsHide:true});
 let browser;
 try {
  await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);});
  browser=await playwright.chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage(); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://cdn.jsdelivr.net/**',route=>route.fulfill({contentType:'application/javascript',body:`(${mockSDK.toString()})();`}));
  const go=name=>page.goto(`http://localhost:8084/frontend/pages/${name}.html`);
  await go('dashboard');
  assert.equal(new URL(page.url()).pathname,'/dashboard');
  await page.reload();
  const save=page.locator('[data-save-job="1"]'); await save.waitFor();
  await save.click(); await page.waitForFunction(()=>document.querySelector('[data-save-job="1"]').textContent.includes('Remove saved job'));
  assert.equal(await page.evaluate(()=>window.applied||0),0);
  await page.getByText('View details',{exact:true}).first().click();
  assert.match(await page.locator('#modal-save-slot').innerText(),/Remove saved job/);
  await go('profile'); await page.locator('#saved-jobs-list h3').waitFor();
  assert.match(await page.locator('#saved-jobs-list').innerText(),/Example Company.*Kuala Lumpur/s);
  await page.getByText('View details',{exact:true}).click(); await page.locator('dialog').waitFor(); await page.getByRole('button',{name:'Close',exact:true}).click();
  await go('skill-analysis'); await page.waitForFunction(()=>!document.getElementById('job-selector').disabled);
  assert.deepEqual(await page.locator('#job-selector option').evaluateAll(options=>options.map(o=>o.value)),['','1']);
  await page.selectOption('#job-selector','1'); await page.locator('#analysis-results').waitFor({state:'visible'});
  await page.locator('[data-save-job="1"]').click(); await page.waitForFunction(()=>document.getElementById('analysis-state').textContent.includes('No saved jobs'));
  assert.equal(await page.locator('#header-apply-btn').isDisabled(),true);
  await go('skill-analysis'); // Empty direct navigation.
  await page.waitForFunction(()=>document.getElementById('analysis-state').textContent.includes('No saved jobs'));
  assert.equal(await page.locator('#analysis-state a').getAttribute('href'),'/jobs');
  await page.goto('http://localhost:8084/frontend/pages/skill-analysis.html?job_id=2');
  await page.locator('#analysis-results').waitFor({state:'visible'});
  const saveBounds=await page.locator('#analysis-save-slot button').boundingBox();
  const applyBounds=await page.locator('#header-apply-btn').boundingBox();
  assert.ok(Math.abs(saveBounds.y-applyBounds.y)<2);
  assert.ok(applyBounds.x-saveBounds.x-saveBounds.width<=16);
  await page.screenshot({path:'tmp/skill-analysis-save-actions.png',fullPage:true});
  await page.evaluate(()=>window.failSave=true); await page.locator('[data-save-job="2"]').click();
  await page.locator('#saved-jobs-message').waitFor(); assert.equal(await page.locator('[data-save-job="2"]').innerText(),'Save job');
  await page.evaluate(()=>{window.failSave=false;localStorage.setItem('test-saves','[1,3]');});
  await go('profile'); await page.locator('#saved-jobs-list h3').first().waitFor();
  assert.match(await page.locator('#saved-jobs-list').innerText(),/Closed/);
  assert.equal(await page.locator('#saved-jobs-list button:disabled').count(),1);
  await page.screenshot({path:'tmp/saved-jobs-profile.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.locator('#saved-jobs-list').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.screenshot({path:'tmp/saved-jobs-mobile.png',fullPage:true});
  await page.setViewportSize({width:1280,height:720});
  await go('skill-analysis'); await page.waitForFunction(()=>!document.getElementById('job-selector').disabled);
  assert.equal(await page.locator('#job-selector option[value="3"]').isDisabled(),true);
  await page.goto('http://localhost:8084/frontend/pages/skill-analysis.html?job_id=3');
  await page.waitForFunction(()=>document.getElementById('analysis-state').textContent.includes('unavailable'));
  assert.equal(await page.locator('#analysis-results').isVisible(),false);
  await go('search'); await page.locator('[data-save-job="1"]').waitFor(); assert.match(await page.locator('[data-save-job="1"]').innerText(),/Remove saved job/);
  await page.evaluate(()=>localStorage.setItem('fail-save-load','1'));
  await page.goto('http://localhost:8084/frontend/pages/skill-analysis.html?job_id=2');
  await page.locator('#analysis-save-slot button').waitFor();
  assert.equal(await page.locator('#analysis-save-slot button').isEnabled(),true);
  assert.equal(await page.locator('#analysis-save-slot button').innerText(),'Save job');
  assert.match(await page.locator('#saved-jobs-message').innerText(),/could not be loaded/);
  await page.locator('#analysis-save-slot button').click();
  assert.equal(await page.locator('#analysis-save-slot button').isEnabled(),true);
  await page.evaluate(()=>localStorage.removeItem('fail-save-load'));
  await page.locator('#analysis-save-slot button').click();
  await page.waitForFunction(()=>document.querySelector('#analysis-save-slot button').textContent.includes('Remove saved job'));
  assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('test-saves')).includes(2)));
  // Recovery must not turn a Save job click into an unsave of an existing row.
  await page.evaluate(()=>localStorage.setItem('fail-save-load','1'));
  await page.reload(); await page.locator('#analysis-save-slot button').waitFor();
  await page.evaluate(()=>localStorage.removeItem('fail-save-load'));
  await page.locator('#analysis-save-slot button').click();
  await page.waitForFunction(()=>document.querySelector('#analysis-save-slot button').textContent.includes('Remove saved job'));
  assert.ok(await page.evaluate(()=>JSON.parse(localStorage.getItem('test-saves')).includes(2)));
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.goto('http://localhost:8084/frontend/pages/reset-password.html?code=test#type=recovery');
  assert.equal(new URL(page.url()).pathname,'/reset-password');
  assert.equal(new URL(page.url()).search,'?code=test');
  assert.equal(new URL(page.url()).hash,'#type=recovery');
  assert.deepEqual(errors,[]);
 } finally {await browser?.close();server.kill();}
});
