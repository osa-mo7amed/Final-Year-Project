const {test}=require('node:test');
const assert=require('node:assert/strict');
const {database,actor}=require('./database.cjs');
test('saved jobs preserve data, enforce ownership and uniqueness, and retain unavailable listings without enabling applications or analyses',async()=>{
 const db=await database({savedJobs:false});
 const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
 try {
  for(const id of [a,b]) {
   await db.query('insert into auth.users(id,email_confirmed_at) values($1,now())',[id]);
   await db.query('insert into auth.sessions values($1,$1)',[id]);
  }
  await db.exec("insert into public.job_postings(title,company,description,location,job_type) values ('Role','Company','Description','Remote','Internship'),('Other','Company','Description','Remote','Internship')");
  const snapshot=async()=> (await db.query(`select jsonb_build_object('profiles',(select jsonb_agg(p) from public.profiles p),'jobs',(select jsonb_agg(j) from public.job_postings j),'applications',(select jsonb_agg(a) from public.applications a),'recommendations',(select jsonb_agg(r) from public.recommendations r)) value`)).rows[0].value;
  const before=await snapshot();
  const fs=require('node:fs');
  const migration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_saved_jobs.sql'));
  const sql=fs.readFileSync('supabase/migrations/'+migration,'utf8');
  assert.ok(sql.includes(fs.readFileSync('db/008_saved_jobs.sql','utf8')));
  await db.exec(sql);
  assert.deepEqual(await snapshot(),before);
  await actor(db,a);
  await db.query('insert into public.saved_jobs(user_id,job_posting_id) values($1,1),($1,2)',[a]);
  await assert.rejects(db.query('insert into public.saved_jobs(user_id,job_posting_id) values($1,1)',[a]),{code:'23505'});
  await assert.rejects(db.query('insert into public.saved_jobs(user_id,job_posting_id) values($1,1)',[b]),{code:'42501'});
  await assert.rejects(db.query('update public.saved_jobs set user_id=$1',[b]),{code:'42501'});
  await actor(db,b);
  assert.equal((await db.query('select * from public.saved_jobs')).rows.length,0);
  assert.equal((await db.query('delete from public.saved_jobs returning *')).rows.length,0);
  await db.exec('reset role'); assert.deepEqual(await snapshot(),before);
  await db.exec("update public.job_postings set status='Closed' where job_posting_id=1; update public.job_postings set deadline='2000-01-01' where job_posting_id=2");
  await actor(db,b); assert.equal((await db.query('select * from public.job_postings')).rows.length,0);
  await actor(db,a); assert.equal((await db.query('select * from public.job_postings')).rows.length,2);
  for(const id of [1,2]) {
   await assert.rejects(db.query('insert into public.applications(user_id,job_posting_id) values($1,$2)',[a,id]),{code:'42501'});
   assert.equal((await db.query('select public.get_skill_analysis_for_job($1,$2) value',[a,id])).rows[0].value,null);
  }
  assert.equal((await db.query('select * from public.calculate_recommendations_for_user($1)',[a])).rows.length,0);
  await actor(db,null); await assert.rejects(db.exec('select * from public.saved_jobs'),{code:'42501'});
  await actor(db,a); assert.equal((await db.query('select * from public.saved_jobs')).rows.length,2);
  await db.exec('delete from public.saved_jobs where job_posting_id=1');
  await assert.rejects(db.query('insert into public.saved_jobs(user_id,job_posting_id) values($1,1)',[a]),{code:'42501'});
  await db.exec('reset role'); await db.query('delete from auth.sessions where user_id=$1',[a]);
  await actor(db,a); assert.equal((await db.query('select * from public.saved_jobs')).rows.length,0);
 } finally { await db.close(); }
});

test('availability uses inclusive Kuala Lumpur deadlines and distinguishes closed/expired',()=>{
 const vm=require('node:vm'),fs=require('node:fs');
 const context={document:{addEventListener(){}},Intl,Date}; vm.createContext(context);
 vm.runInContext(fs.readFileSync('frontend/js/saved-jobs.js','utf8')+'\nglobalThis.saved=SavedJobs;',context);
 const state=context.saved.availability, job={status:'Active',deadline:'2026-11-30'};
 assert.equal(state(job,new Date('2026-11-30T15:59:59Z')),'Available');
 assert.equal(state(job,new Date('2026-11-30T16:00:00Z')),'Expired');
 assert.equal(state({...job,status:'Closed'},new Date('2026-11-29T00:00:00Z')),'Closed');
 assert.equal(state({status:'Active',deadline:null}),'Available');
 assert.equal(state(null),'Unavailable');
});
