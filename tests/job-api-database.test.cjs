const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {database,actor}=require('./database.cjs');
const {normalize,defaultConfig}=require('../server/jobs/eligibility.cjs');
const admin='11111111-1111-4111-8111-111111111111',student='22222222-2222-4222-8222-222222222222';
async function setup(){const db=await database();await db.exec(fs.readFileSync('db/009_job_api_imports.sql','utf8'));await db.exec(fs.readFileSync('db/010_job_publication_review.sql','utf8'));for(const id of [admin,student]){await db.query('insert into auth.users(id,email_confirmed_at) values($1,now())',[id]);await db.query('insert into auth.sessions values($1,$1)',[id]);}await db.query("update public.users set role='Admin' where id=$1",[admin]);return db;}
const raw={job_id:'test-1',job_title:'Software Internship',employer_name:'Synthetic Employer',job_country:'MY',job_location:'Malaysia',job_employment_type:'INTERN',job_description:'Requirements:\nPython required.',job_apply_link:'https://example.com/jobs/1',job_google_link:'https://example.com/source/1',job_apply_is_direct:true};
async function stage(db,change={},status='completed'){
 await actor(db,admin);const p=normalize({...raw,...change},[{skill_id:1,skill_name:'Python'}]);
 const rid=(await db.query('select public.start_job_import($1) id',[defaultConfig])).rows[0].id;
 await db.query('select public.finish_job_import($1,$2,null,$3)',[rid,status,[p]]);
 const cid=(await db.query('select candidate_id from job_import_candidates where run_id=$1',[rid])).rows[0].candidate_id;
 return {rid,cid,p};
}
async function approve(db,cid){await db.query('select public.review_job_import($1,true,$2,true,null,true)',[cid,'Reviewed source rights and eligibility evidence.']);}

test('review fails closed; uncertain listings need resolution; expired approved listings never publish',async()=>{
 const db=await setup();try{
  await db.exec('update private.job_import_settings set publication_enabled=true');
  const uncertain=await stage(db,{job_description:'Requirements: Minimum 2 years experience required. Python required.'},'bounded');
  assert.equal(uncertain.p.decision,'review');
  await assert.rejects(db.query('select review_job_import($1,true,null,true,null,true)',[uncertain.cid]),/eligibility/);
  await assert.rejects(db.query('select review_job_import($1,true,$2,true,null,false)',[uncertain.cid,'Reviewed source evidence']),/eligibility/);
  await db.query('select publish_job_import($1)',[uncertain.rid]);
  assert.equal((await db.query('select count(*) n from job_postings')).rows[0].n,0);
  await approve(db,uncertain.cid);await db.query('select publish_job_import($1)',[uncertain.rid]);
  assert.equal((await db.query('select count(*) n from job_postings')).rows[0].n,1);
  for(const field of ['expires_at','valid_until','retrieved_at','deadline']){
   const c=await stage(db,{job_id:'expired-'+field,job_title:'Software Internship '+field});await approve(db,c.cid);await db.exec('reset role');
   const path=field==='deadline'?['job','deadline']:['source',field];
   await db.query("update job_import_candidates set payload=jsonb_set(payload,$1,to_jsonb((now()-interval '2 days')::text)) where candidate_id=$2",[path,c.cid]);
   await actor(db,admin);await db.query('select publish_job_import($1)',[c.rid]);
   assert.equal((await db.query('select outcome from job_import_candidates where candidate_id=$1',[c.cid])).rows[0].outcome,'stale_preview_refresh_required');
  }
  assert.equal((await db.query('select count(*) n from job_postings')).rows[0].n,1);
  await db.exec('reset role; delete from private.job_import_settings');await actor(db,admin);
  assert.equal((await db.query('select job_import_publication_enabled() enabled')).rows[0].enabled,false);
  await assert.rejects(db.query('select publish_job_import($1)',[uncertain.rid]),/Publication disabled/);
  await actor(db,student);await assert.rejects(db.query('select job_import_publication_enabled()'),/Not authorized/);
 }finally{await db.close();}
});
test('import lifecycle: publication gate, upserts, preservation, conflicts, closure and RLS',async()=>{
 const db=await setup();try{
  const first=await stage(db);await approve(db,first.cid);
  await assert.rejects(db.query('select public.publish_job_import($1)',[first.rid]),/Publication disabled/);
  await db.exec('reset role; update private.job_import_settings set publication_enabled=true');await actor(db,admin);
  await db.query('select public.publish_job_import($1)',[first.rid]);
  const jid=(await db.query('select job_posting_id from job_postings')).rows[0].job_posting_id;
  await db.query('select public.publish_job_import($1)',[first.rid]);assert.equal((await db.query('select * from job_postings')).rows.length,1);
  await actor(db,student);await db.query('insert into saved_jobs(user_id,job_posting_id) values($1,$2)',[student,jid]);
  await assert.rejects(db.query("insert into applications(user_id,job_posting_id,status) values($1,$2,'Submitted')",[student,jid]),{code:'42501'});
  assert.equal((await db.query('select * from job_import_candidates')).rows.length,0);
  await assert.rejects(db.query('select public.start_job_import($1)',[{}]),{code:'42501'});
  await db.exec('reset role');await db.query('insert into applications(user_id,job_posting_id) values($1,$2)',[student,jid]);
  const second=await stage(db,{job_description:'Requirements:\nPython required.\nDegree required.'});await approve(db,second.cid);await db.query('select public.publish_job_import($1)',[second.rid]);
  assert.equal((await db.query('select * from job_postings')).rows.length,1);assert.equal((await db.query('select count(*) n from saved_jobs')).rows[0].n,0,'Admin does not see another user saves');
  await db.exec('reset role');assert.equal((await db.query('select count(*) n from saved_jobs')).rows[0].n,1);assert.equal((await db.query('select count(*) n from applications')).rows[0].n,1);
  await db.query("update job_postings set title='Administrator title' where job_posting_id=$1",[jid]);
  const third=await stage(db);await approve(db,third.cid);await db.query('select public.publish_job_import($1)',[third.rid]);
  assert.equal((await db.query('select title from job_postings')).rows[0].title,'Administrator title');
  assert.equal((await db.query('select outcome from job_import_candidates where candidate_id=$1',[third.cid])).rows[0].outcome,'conflict_admin_edit_or_archived');
  const closed=await stage(db,{job_is_expired:true});await db.query('select public.publish_job_import($1)',[closed.rid]);
  await actor(db,student);assert.equal((await db.query('select status from job_postings')).rows[0].status,'Closed');
  assert.equal((await db.query('select * from public.calculate_recommendations_for_user($1)',[student])).rows.length,0);
  assert.equal((await db.query('select * from applications')).rows.length,1);
  await actor(db,null);await assert.rejects(db.exec('select * from job_import_runs'),{code:'42501'});
 }finally{await db.close();}
});
test('partial batches cannot publish; missing rights, budget limits, manual duplicates and stale previews are enforced',async()=>{
 const db=await setup();try{
  await db.exec('update private.job_import_settings set publication_enabled=true');
  const partial=await stage(db,{},'partial');await assert.rejects(approve(db,partial.cid),/Incomplete/);await assert.rejects(db.query('select public.publish_job_import($1)',[partial.rid]),/complete previews/);
  const clean=await stage(db);await assert.rejects(db.query('select public.review_job_import($1,true,$2,false,null)',[clean.cid,'Reviewed listing']),/source rights/);
  await approve(db,clean.cid);await db.exec('reset role');await db.query("insert into job_postings(title,company,description,location,job_type) values($1,$2,'Manual content',$3,'Internship')",[raw.job_title,raw.employer_name,raw.job_location]);await actor(db,admin);
  await db.query('select public.publish_job_import($1)',[clean.rid]);assert.equal((await db.query('select description from job_postings')).rows[0].description,'Manual content');
  const rid=(await db.query('select public.start_job_import($1) id',[{}])).rows[0].id;await db.query('select public.reserve_job_import_request($1,1)',[rid]);await assert.rejects(db.query('select public.reserve_job_import_request($1,1)',[rid]),/budget/);
 }finally{await db.close();}
});

test('stale listings are hidden from ranking, retain saved history, and cannot be saved again',async()=>{
 const db=await setup();try{
  await db.exec('update private.job_import_settings set publication_enabled=true');const c=await stage(db);await approve(db,c.cid);await db.query('select public.publish_job_import($1)',[c.rid]);
  const jid=(await db.query('select job_posting_id from job_postings')).rows[0].job_posting_id;
  await actor(db,student);await db.query('insert into saved_jobs(user_id,job_posting_id) values($1,$2)',[student,jid]);
  await db.exec('reset role');await db.query("update job_postings set external_metadata=external_metadata||jsonb_build_object('valid_until',now()-interval '1 day') where job_posting_id=$1",[jid]);
  await actor(db,student);assert.equal((await db.query('select * from job_postings')).rows.length,1);assert.equal((await db.query('select * from calculate_recommendations_for_user($1)',[student])).rows.length,0);
  await db.query('delete from saved_jobs where job_posting_id=$1',[jid]);await assert.rejects(db.query('insert into saved_jobs(user_id,job_posting_id) values($1,$2)',[student,jid]),{code:'42501'});
  await actor(db,admin);assert.equal((await db.query('select expire_imported_jobs() n')).rows[0].n,1);
  const stale=await stage(db,{job_id:'stale-new',job_title:'Different Software Internship'});await approve(db,stale.cid);await db.exec('reset role');
  await db.query("update job_import_candidates set payload=jsonb_set(payload,'{source,retrieved_at}',to_jsonb((now()-interval '2 days')::text)) where candidate_id=$1",[stale.cid]);await actor(db,admin);await db.query('select publish_job_import($1)',[stale.rid]);
  assert.equal((await db.query('select outcome from job_import_candidates where candidate_id=$1',[stale.cid])).rows[0].outcome,'stale_preview_refresh_required');
 }finally{await db.close();}
});

test('migration preserves existing rows and score function; fresh setup and upgrade have matching API schema',async()=>{
 const db=await database();try{
  await db.exec("insert into job_postings(title,company,description,location,job_type) values('Manual','Company','Do not change','Malaysia','Internship')");
  const rows=(await db.query('select * from job_postings')).rows;
  const score=(await db.query("select pg_get_functiondef('public.score_compatibility(jsonb,jsonb)'::regprocedure) d")).rows[0].d;
  const sql=fs.readFileSync('db/009_job_api_imports.sql','utf8');await db.exec(sql);
  assert.equal((await db.query("select pg_get_functiondef('public.score_compatibility(jsonb,jsonb)'::regprocedure) d")).rows[0].d,score);
  const after=(await db.query('select * from job_postings')).rows.map(({external_metadata,...rest})=>rest);assert.deepEqual(after,rows);
  const migration=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_job_api_imports.sql'));assert.ok(fs.readFileSync('supabase/migrations/'+migration,'utf8').includes(sql));
  assert.ok(fs.readFileSync('db/000_run_all.sql','utf8').includes(sql));
 }finally{await db.close();}
});
