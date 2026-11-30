// Explicit live verification: synthetic accounts only; secrets stay in ignored tmp/.
// prepare writes SQL for an authorized operator to execute. verify uses real Auth/REST/UI.
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const config=fs.readFileSync('frontend/js/supabase-config.js','utf8');
const {url,key}=vm.runInNewContext(config.replace(/const supabaseClient[\s\S]*/, '')+';({url:SUPABASE_URL,key:SUPABASE_ANON_KEY})');
const file='tmp/saved-jobs-live-accounts.json';
async function request(path,method='GET',body,token=key){
 const response=await fetch(url+path,{method,headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const text=await response.text();return {status:response.status,data:text?JSON.parse(text):null};
}
async function main(){
 if(process.argv[2]==='prepare'){
  fs.mkdirSync('tmp',{recursive:true});
  const accounts=[1,2].map(()=>({id:crypto.randomUUID(),email:`saved-jobs-test-${crypto.randomUUID()}@example.invalid`,password:crypto.randomBytes(24).toString('base64url')}));
  fs.writeFileSync(file,JSON.stringify(accounts));
  const quote=s=>"'"+s.replaceAll("'","''")+"'";
  fs.writeFileSync('tmp/saved-jobs-live-setup.sql','begin;\n'+accounts.map(a=>`
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change)
values(${quote(a.id)},'00000000-0000-0000-0000-000000000000','authenticated','authenticated',${quote(a.email)},extensions.crypt(${quote(a.password)},extensions.gen_salt('bf')),now(),'{"provider":"email","providers":["email"],"saved_jobs_test":true}','{"full_name":"Synthetic saved jobs test","role":"Student"}',now(),now(),'','','','');
insert into auth.identities(provider_id,user_id,identity_data,provider,created_at,updated_at) values(${quote(a.id)},${quote(a.id)},jsonb_build_object('sub',${quote(a.id)},'email',${quote(a.email)},'email_verified',true),'email',now(),now());`).join('\n')+'\ncommit;');
  fs.writeFileSync('tmp/saved-jobs-live-cleanup.sql',`delete from auth.users where id in (${accounts.map(a=>quote(a.id)).join(',')}) and raw_app_meta_data->>'saved_jobs_test'='true';`);
  console.log('Prepared isolated synthetic accounts. Execute setup SQL, verify, then cleanup SQL.');return;
 }
 if(process.argv[2]!=='verify')throw Error('Use prepare or verify');
 const accounts=JSON.parse(fs.readFileSync(file));
 const tokens=[];
 for(const a of accounts){const r=await request('/auth/v1/token?grant_type=password','POST',{email:a.email,password:a.password});assert.equal(r.status,200,'Synthetic login');tokens.push(r.data.access_token);}
 const jobs=await request('/rest/v1/rpc/calculate_recommendations_for_user','POST',{p_user_id:accounts[0].id},tokens[0]);
 assert.equal(jobs.status,200);assert.ok(jobs.data.length>=2);
 const [job,other]=jobs.data;
 const payload={user_id:accounts[0].id,job_posting_id:job.job_posting_id};
 assert.equal((await request('/rest/v1/saved_jobs?user_id=eq.'+accounts[0].id,'DELETE',null,tokens[0])).status,204);
 assert.equal((await request('/rest/v1/saved_jobs','POST',payload,tokens[0])).status,201);
 assert.equal((await request('/rest/v1/saved_jobs','POST',payload,tokens[0])).status,409);
 const joined=await request('/rest/v1/saved_jobs?select=job_posting_id,job_postings(*)','GET',null,tokens[0]);
 assert.equal(joined.status,200);assert.equal(joined.data[0].job_postings.title,job.title);
 assert.deepEqual((await request('/rest/v1/saved_jobs?select=*','GET',null,tokens[1])).data,[]);
 assert.equal((await request('/rest/v1/saved_jobs','POST',{...payload,job_posting_id:other.job_posting_id},tokens[1])).status,403);
 await request('/rest/v1/saved_jobs?job_posting_id=eq.'+job.job_posting_id,'DELETE',null,tokens[1]);
 assert.equal((await request('/rest/v1/saved_jobs?select=*','GET',null,tokens[0])).data.length,1);
 const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright');
 const server=require('node:child_process').spawn(process.execPath,['scripts/serve.cjs'],{env:{...process.env,PORT:'8085'},windowsHide:true});
 let browser;
 try {
  await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);});
  browser=await playwright.chromium.launch({channel:'msedge',headless:true});
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const root='http://localhost:8085/frontend/pages/';
  await page.goto(root+'login.html');
  await page.locator('#email').fill(accounts[0].email);await page.locator('#password').fill(accounts[0].password);
  await page.locator('button[type="submit"]').click();await page.waitForURL('**/dashboard.html');
  const save=page.locator(`[data-save-job="${job.job_posting_id}"]`);await save.waitFor();assert.match(await save.innerText(),/Saved/);
  await page.goto(root+'profile.html');await page.locator('#saved-jobs-list h3').waitFor();
  assert.equal(await page.locator('#saved-jobs-list h3').innerText(),job.title);
  await page.goto(root+'skill-analysis.html');await page.locator(`#job-selector option[value="${job.job_posting_id}"]`).waitFor({state:'attached'});
  assert.deepEqual(await page.locator('#job-selector option').evaluateAll(options=>options.map(o=>o.value)),['',String(job.job_posting_id)]);
  await page.selectOption('#job-selector',String(job.job_posting_id));await page.locator('#analysis-results').waitFor({state:'visible'});
  await page.locator('#analysis-save-slot button').click();await page.waitForFunction(()=>document.getElementById('analysis-state').textContent.includes('No saved jobs'));
  await page.goto(root+'skill-analysis.html?job_id='+other.job_posting_id);await page.locator('#analysis-results').waitFor({state:'visible'});
  await page.locator('#analysis-save-slot button').click();await page.waitForFunction(()=>document.querySelector('#analysis-save-slot button').textContent.includes('Saved'));
  await page.reload();await page.waitForFunction(()=>document.querySelector('#analysis-save-slot button')?.textContent.includes('Saved'));
  await page.locator('#logout-btn').click();await page.waitForURL('**/login.html');
  await page.locator('#email').fill(accounts[0].email);await page.locator('#password').fill(accounts[0].password);
  await page.locator('button[type="submit"]').click();await page.waitForURL('**/dashboard.html');
  await page.locator(`[data-save-job="${other.job_posting_id}"]`).waitFor();
  assert.match(await page.locator(`[data-save-job="${other.job_posting_id}"]`).innerText(),/Saved/);
  assert.deepEqual((await request('/rest/v1/applications?select=*','GET',null,tokens[0])).data,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS: live save, duplicate rejection, ownership, nested job read, profile, saved-only selector, unsave, unsaved direct link, reload, sign-out/sign-in persistence, no application side effect.');
 } finally {await browser?.close();server.kill();}
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
