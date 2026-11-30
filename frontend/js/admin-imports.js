'use strict';
let runs=[],candidates=[],runId=null,publishing=false;
const el=id=>document.getElementById(id);
const messages={missing_api_key:'Add the replacement JSEARCH_API_KEY to the server environment, then restart the server.',missing_server_supabase_configuration:'Configure SUPABASE_URL and SUPABASE_ANON_KEY on the server. No data has been imported.',database_request_failed_check_migration:'The database request failed. Check that the import migration is installed and that your administrator session is active.',publication_disabled_pending_deployment_review:'Publication is disabled until deployment and preview review are complete.'};
async function request(path='',body) {
  const {data:{session}}=await supabaseClient.auth.getSession();
  if(!session)throw new Error('Sign in again to continue.');
  const response=await fetch('/api/job-imports'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw new Error(messages[data.error]||String(data.error||'Request failed').replaceAll('_',' '));return data;
}
function node(tag,text,className){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(className)n.className=className;return n;}
function message(text){el('import-message').textContent=text;}
function summary(run){
  el('import-counts').replaceChildren(...Object.entries(run?.counts||{}).map(([k,v])=>node('span',`${k.replaceAll('_',' ')}: ${v}`)));
  el('run-status').textContent=run?`${run.status.toUpperCase()}${run.status==='bounded'?' — page cap reached; this is a bounded sample':''}${run.error?' — '+run.error.replaceAll('_',' '):''}. Requests: ${run.requests}. ${run.status==='completed'&&run.counts?.eligible===0&&run.counts?.uncertain===0?'Fetch succeeded; no eligible listings.':''}`:'';
  el('publish-btn').disabled=!publishing||!run||!['completed','bounded'].includes(run.status);
}
async function refresh(){
  const data=await request();runs=data.runs;publishing=data.publishingEnabled;
  el('configuration').textContent=`${data.config.countries.map(c=>c.name).join(', ')} · ${data.config.roleFamilies.join(', ')} · up to ${data.config.maxRequestsPerRun} requests per run.`;
  el('key-status').textContent=`${data.keyConfigured?'Server key configured.':'Server key not configured.'} ${publishing?'Publication enabled.':'Preview only — publication disabled.'}`;
  el('preview-btn').disabled=!data.keyConfigured;el('expire-btn').disabled=!publishing;
  el('run-selector').replaceChildren(node('option','Select an import'));
  el('run-selector').firstChild.value='';
  runs.forEach(r=>{const o=node('option',`#${r.run_id} · ${new Date(r.created_at).toLocaleString()} · ${r.status}`);o.value=r.run_id;el('run-selector').append(o);});
  if(runId)el('run-selector').value=runId;summary(runs.find(r=>r.run_id===runId));
}
async function loadRun(id){runId=Number(id)||null;candidates=runId?(await request('/'+runId)).candidates:[];summary(runs.find(r=>r.run_id===runId));render();}
function render(){
  const shown=candidates.filter(c=>el('decision-filter').value==='all'||c.payload.decision===el('decision-filter').value);
  el('candidates').replaceChildren();if(!shown.length)el('candidates').append(node('p','No listings in this view.','import-empty'));
  for(const c of shown){
    const p=c.payload,card=node('article',null,'import-card');card.dataset.decision=p.decision;
    card.append(node('span',`${p.decision.toUpperCase()} · ${c.outcome||c.review_status} · proposed ${p.action||'reject'}`,'import-badge'),node('h3',p.job?.title||'Malformed listing'),node('p',`${p.job?.company||'Unknown employer'} · ${p.job?.location||'Unknown location'}`));
    card.append(node('p',[...(p.reasons||[]),...(p.unknown||[])].map(x=>x.replaceAll('_',' ')).join(' · ')||'Platform eligibility checks passed.'));
    if(p.source){
      card.append(node('p',`${p.source.provider} / ${p.source.publisher} · Retrieved ${p.source.retrieved_at} · ${p.source.availability}`));
      for(const [label,url] of [['Original source',p.source.source_url],['Application destination',p.source.application_url]]){
        if(/^https?:\/\//i.test(url||'')){const a=node('a',label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';card.append(a,document.createTextNode(' · '));}
      }
    }
    const detail=node('details');detail.append(node('summary','Requirements and proposed changes'));
    detail.append(node('h4','Required and preferred skills'));
    const list=node('ul');for(const s of p.skills||[])list.append(node('li',`${s.skill_name} — ${s.is_required?'Required':'Preferred'}: ${s.evidence}`));detail.append(list);
    if(!p.skills?.length)detail.append(node('p','No mapped requirements. Compatibility will be unassessed.'));
    detail.append(node('h4','Unassessed requirements'));
    for(const u of p.unassessed||[])detail.append(node('p',`${u.text} — ${u.reason}`));
    if(p.previous){detail.append(node('h4','Current listing'),node('pre',JSON.stringify(p.previous,null,2)));}
    detail.append(node('h4','Proposed listing'),node('pre',JSON.stringify(p.job,null,2)));card.append(detail);
    if(p.decision!=='rejected'&&!c.outcome){
      const edit=node('details');edit.append(node('summary','Correct publication fields (source evidence required)'));
      const json=node('textarea');json.className='form-control job-json';json.value=JSON.stringify(p.job,null,2);json.setAttribute('aria-label','Publication fields JSON');edit.append(json);card.append(edit);
      const noteLabel=node('label','Review evidence and any resolved uncertainty');const note=node('textarea');note.className='form-control';note.value=c.review_note||'';noteLabel.append(note);card.append(noteLabel);
      const rightsLabel=node('label');const rights=node('input');rights.type='checkbox';rights.checked=c.rights_confirmed;rightsLabel.append(rights,document.createTextNode(' I confirmed that this source permits the intended storage and display.'));card.append(rightsLabel);
      for(const [label,approve] of [['Approve for publication',true],['Reject listing',false]]){
        const btn=node('button',label,'btn '+(approve?'btn-primary':'btn-outline'));btn.disabled=!['completed','bounded'].includes(runs.find(r=>r.run_id===runId)?.status);
        btn.onclick=async()=>{btn.disabled=true;try{if(approve&&(!rights.checked||note.value.trim().length<10))throw new Error('Confirm source rights and provide a review note of at least 10 characters.');await request('/review',{candidate_id:c.candidate_id,approve,note:note.value,rights_confirmed:rights.checked,job:JSON.parse(json.value)});message('Review saved. Publication is a separate action.');await loadRun(runId);}catch(e){message(e.message);btn.disabled=false;}};card.append(btn);
      }
    }
    el('candidates').append(card);
  }
}
document.addEventListener('DOMContentLoaded',async()=>{
  if(!await requireAuth('Admin'))return;
  el('logout-btn').onclick=handleLogout;el('decision-filter').onchange=render;
  el('run-selector').onchange=()=>loadRun(el('run-selector').value).catch(e=>message(e.message));
  el('preview-btn').onclick=async()=>{el('preview-btn').disabled=true;message('Fetching a bounded preview. Listings will not be published.');try{const r=await request('/preview',{});runId=r.run_id;await refresh();await loadRun(runId);message(r.status==='failed'||r.status==='partial'?'Import incomplete. Inspect the run status; publication is blocked.':'Preview ready. Review eligibility, evidence and source rights.');}catch(e){message(e.message);}finally{el('preview-btn').disabled=false;}};
  el('publish-btn').onclick=async()=>{el('publish-btn').disabled=true;try{const r=await request('/publish',{run_id:runId});message('Publication result: '+JSON.stringify(r.result));await refresh();await loadRun(runId);}catch(e){message(e.message);el('publish-btn').disabled=false;}};
  el('expire-btn').onclick=async()=>{try{const r=await request('/expire',{});message(`${r.result} listings closed. Saved jobs and application records retained.`);}catch(e){message(e.message);}};
  try{await refresh();}catch(e){message(e.message);el('configuration').textContent='Import service needs configuration.';}
});
