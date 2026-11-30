const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {database}=require('./database.cjs');
let db;
before(async()=>{db=await database();});
after(async()=>db?.close());
const skills=required=>[1,2].map(skill_id=>({skill_id,is_required:required}));
const score=async(profile,job)=>(await db.query('select public.score_compatibility($1,$2) value',[profile,job])).rows[0].value;

test('no job skills: null score even with matching title interests and employer industry',async()=>{
  const result=await score({field_of_study:'Computer Science',career_interests:'Operations'},
    {title:'Operations Assistant Internship',industry:'Information Technology'});
  assert.equal(result.match_score,null);
  assert.equal(result.assessment_status,'insufficient');
  assert.equal(result.factors.required,0);
  assert.equal(result.factors.field,0);
  assert.match(result.explanation,/Insufficient requirements to assess/);
});
test('preferred-only: zero, partial and complete actual matches without weight redistribution',async()=>{
  for(const [ids,expected] of [[[],0],[[1],10],[[1,2],20]]) {
    const result=await score({skill_ids:ids},{skills:skills(false)});
    assert.equal(result.match_score,expected);
    assert.equal(result.assessment_status,'limited');
    assert.equal(result.required_total,0);
    assert.equal(result.preferred_matched,ids.length);
    assert.match(result.explanation,/mandatory requirements are unknown/);
  }
});
test('required: zero, partial and complete actual matches',async()=>{
  for(const [ids,expected] of [[[],0],[[1],25],[[1,2],50]]) {
    const result=await score({skill_ids:ids},{skills:skills(true)});
    assert.equal(result.match_score,expected);
    assert.equal(result.required_matched,ids.length);
    assert.equal(result.required_total,2);
  }
});
test('mixed coverage retains fixed weights and rounds once',async()=>{
  const result=await score({skill_ids:[1,2,4],career_interests:'Python, missing, PYTHON, ,'},
    {title:'Python engineer',skills:[1,2,3].map(skill_id=>({skill_id,is_required:true})).concat({skill_id:4,is_required:false})});
  assert.equal(result.match_score,60.83);
});
test('unrelated role at technology employer receives no academic points; empty profiles earn nothing',async()=>{
  const job={title:'Operations Assistant',industry:'Information Technology',skills:skills(true)};
  assert.equal((await score({field_of_study:'Computer Science'},job)).match_score,0);
  assert.equal((await score({},job)).match_score,0);
  assert.equal((await score({},{skills:skills(false)})).match_score,0);
});
test('interests ignore descriptions, import markers, source URLs and provenance; title evidence works',async()=>{
  const job={title:'Assistant [internmatch-my-2026-11-29] https://example.com/python',
    description:'Python duties\nSource URL: https://software.example.com\n[external:javascript]\nRetrieved: 2026-11-29',skills:skills(true)};
  for(const tag of ['python','internmatch','software','javascript','retrieved'])
    assert.equal((await score({career_interests:tag},job)).factors.interests,0,tag);
  assert.equal((await score({career_interests:'Assistant'},job)).factors.interests,1);
});
test('migration is repeatable, preserves rows and grants, and RPC ranks assessed zero ahead of unknown',async()=>{
  const file=fs.readdirSync('supabase/migrations').find(f=>f.endsWith('_honest_requirement_scores.sql'));
  const migration=fs.readFileSync('supabase/migrations/'+file,'utf8');
  assert.ok(migration.includes(fs.readFileSync('db/006_recommendation_rpc.sql','utf8').trim()));
  const historical=fs.readFileSync('supabase/migrations/20261112223800_secure_consistent_internmatch.sql','utf8');
  await db.exec(historical.split('-- Source: db/007_security_and_writes.sql')[0]);
  assert.equal((await score({},{})).match_score,50);
  assert.equal((await score({field_of_study:'Computer Science'},{title:'Operations Assistant Internship',industry:'Information Technology'})).match_score,65);
  await db.exec("insert into job_postings(title,company,description,job_type,location) values ('Unknown','Test','Source URL: https://example.com','Internship','Malaysia'),('Assessed','Test','Original description','Internship','Malaysia')");
  await db.exec('insert into job_skills(job_posting_id,skill_id) values (2,1)');
  const tables=['job_postings','job_skills','skills','users','profiles','profile_skills','applications','recommendations'];
  const before=await Promise.all(tables.map(t=>db.query(`select * from ${t}`)));
  const grants=await db.query("select proname,proacl from pg_proc where pronamespace='public'::regnamespace order by proname");
  await db.exec(migration);await db.exec(migration);
  for(let n=0;n<tables.length;n++) assert.deepEqual((await db.query(`select * from ${tables[n]}`)).rows,before[n].rows);
  assert.deepEqual((await db.query("select proname,proacl from pg_proc where pronamespace='public'::regnamespace order by proname")).rows,grants.rows);
  // Stub local authorization, without inserting accounts, profiles or sessions.
  await db.exec("create or replace function auth.uid() returns uuid language sql as $$select '11111111-1111-4111-8111-111111111111'::uuid$$; create or replace function private.actor_active() returns boolean language sql as $$select true$$");
  const rows=(await db.query('select * from calculate_recommendations_for_user(auth.uid())')).rows;
  assert.deepEqual(rows.map(r=>r.job_posting_id),[2,1]);
  assert.equal(rows[1].match_score,null);
  const detail=(await db.query('select get_skill_analysis_for_job(auth.uid(),1) value')).rows[0].value;
  assert.equal(detail.match_score,null);
  assert.equal(detail.explanation,rows[1].explanation);
});

function uiContext(jobs,controller) {
  const elements={};
  const el=id=>elements[id] ||= {textContent:'',innerHTML:'',style:{},children:[],remove(){delete elements[id]},after(){},prepend(...c){this.children.unshift(...c)},setAttribute(){},appendChild(c){this.children.push(c)},replaceChildren(...c){this.children=c;},classList:{add(){}}};
  const ctx={SavedJobs:{button:()=>({}),availability:()=> 'Available'},window:{},document:{addEventListener(){},getElementById:el,createElement:()=>({style:{},querySelector:()=>({prepend(){},append(){},parentElement:{prepend(){},append(){}}})})},performance:{now:()=>0},
    supabaseClient:{rpc:async()=>({data:jobs,error:null})},URLSearchParams,console};
  vm.createContext(ctx);
  for(const file of ['recommendations',controller].filter(Boolean)) vm.runInContext(fs.readFileSync(`frontend/js/${file}.js`,'utf8'),ctx);
  return {ctx,el};
}
const unknown={job_posting_id:1,title:'Operations Assistant',company:'Experian',location:'Malaysia',job_type:'Internship',match_score:null,matched_skills:[],missing_skills:[],skills_list:[],explanation:'Insufficient requirements to assess.'};
test('frontend preserves null and ranks assessed zero before insufficient data',async()=>{
  const zero={...unknown,job_posting_id:2,match_score:0,missing_skills:skills(true)};
  const {ctx}=uiContext([unknown,zero]);
  const result=await ctx.fetchRecommendations('fixture');
  assert.equal(result[0].job_posting_id,2);
  assert.equal(result[1].match_score,null);
  assert.match(ctx.assessmentView(unknown).label,/Insufficient requirements/);
  assert.match(ctx.assessmentView({...zero,missing_skills:skills(false)}).label,/Limited assessment/);
});
test('dashboard, modal and search render insufficient label and both counts',async()=>{
  const d=uiContext([unknown],'dashboard');
  await d.ctx.generateAndRenderRecommendations();
  d.ctx.openJobModal(unknown);
  const s=uiContext([unknown],'search');s.ctx.renderJobResults([unknown]);
  for(const html of [d.el('recommendations-container').children[0].innerHTML,d.el('modal-meta').innerHTML,s.el('search-results-container').children[0].innerHTML]) {
    assert.match(html,/Insufficient requirements to assess/);
    assert.match(html,/Required: 0\/0/);assert.match(html,/Preferred: 0\/0/);
    assert.doesNotMatch(html,/0\.00%|null%/);
  }
});
test('skill analysis and guidance never claim no gaps for unknown or preferred-only requirements',async()=>{
  for(const job of [unknown,{...unknown,match_score:20,matched_skills:skills(false)}]) {
    const {ctx,el}=uiContext([job],'skill-analysis');await ctx.analyzeJob(1);
    assert.match(el('analysis-summary-text').textContent,/Required: 0\/0/);
    for(const id of ['missing-skills-list','guidance-container']) {
      assert.match(el(id).textContent,/unknown/);
      assert.doesNotMatch(el(id).textContent,/no skill gaps|Outstanding|satisfies all/i);
    }
  }
});
