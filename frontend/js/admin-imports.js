'use strict';
let runs=[],candidates=[],runId=null,publishing=false;
const el=id=>document.getElementById(id);
const messages={database_unavailable:'We could not reach the database. Please try again shortly.',missing_api_key:'Job search is not connected yet. Ask the site owner to configure the JSearch connection.',missing_server_supabase_configuration:'The database connection needs setup. Ask the site owner to check the server settings.',database_request_failed_check_migration:'We could not save this action. Check the review requirements and try again. If it still fails, ask the site owner to check that the latest update is deployed.',publication_disabled_pending_deployment_review:'Publishing is turned off. Ask the site owner to enable it; your saved reviews are kept.'};
async function request(path='',body) {
  const {data:{session}}=await supabaseClient.auth.getSession();
  if(!session)throw new Error('Sign in again to continue.');
  const response=await fetch('/api/job-imports'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const data=await response.json();if(!response.ok)throw new Error(messages[data.error]||String(data.error||'Request failed').replaceAll('_',' '));return data;
}
function node(tag,text,className){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(className)n.className=className;return n;}
function message(text){el('import-message').textContent=text;}
const batchLabels={completed:'Ready to review',bounded:'Ready to review (limited sample)',partial:'Incomplete — find a new batch',failed:'Search failed',running:'Search in progress'};
const outcomeLabels={imported:'Published',updated:'Existing listing updated',closed:'Closed',conflict_admin_edit_or_archived:'Skipped — administrator changes preserved',duplicate_existing_preserved:'Skipped — already in InternMatch',skipped_older_preview:'Skipped — a newer version exists',stale_preview_refresh_required:'Skipped — find a fresh listing before publishing'};
const reasonLabels={malformed_record:'The source returned an unreadable listing.',missing_or_invalid_provider_id:'The source did not provide a valid listing ID.',missing_or_oversized_publication_fields:'Some job details are missing or too long. Check and edit the details below.',missing_safe_source_or_application_url:'A valid source or application link is missing.',unknown_country:'Confirm which country this job is open to.',outside_supported_countries:'This job is outside the countries included in this search.',region_not_confirmed:'Confirm that the job is in the selected region.',remote_applicant_location_unconfirmed:'Confirm that remote applicants can work from the selected country.',role_field_unconfirmed:'Confirm that this job fits the selected career areas.',senior_or_management_role:'This is a senior or management role.',entry_level_not_confirmed:'Confirm that students or recent graduates can apply.',ambiguous_experience_requirement:'The experience requirement is unclear. Check it with the source.',conflicting_experience_evidence:'The listing gives conflicting experience requirements.',incompatible_required_experience:'The required experience is too high for an entry-level role.',experience_above_one_year_review:'This job asks for more than one year of experience. Confirm that recent graduates are eligible.',provider_experience_not_supported_by_text:'The source’s experience estimate is not supported by the description.',invalid_expiration:'The closing date could not be read. Check it with the source.',expired:'The application deadline has passed.',withdrawn:'The source says this job is closed.',employment_type_unknown:'Confirm whether this is an internship, full-time or part-time role.',duplicate_in_batch:'This listing appears more than once in this batch.',existing_manual_or_legacy_listing:'This job already exists in InternMatch. The existing listing will be kept.'};
function readable(value){return String(value||'').replaceAll('_',' ');}
function listingDetails(job){
  const section=node('div');
  for(const [key,label] of Object.entries({title:'Job title',company:'Employer',location:'Location',job_type:'Job type',industry:'Industry',deadline:'Closing date',description:'Description'})){
    section.append(node('h4',label),node('p',job?.[key]||'Not provided'));
  }
  return section;
}
function summary(run){
  const current=candidates.filter(c=>Number(c.run_id)===runId);
  const approved=current.filter(c=>c.review_status==='approved'&&!c.outcome).length;
  const pending=current.filter(c=>c.review_status==='pending'&&c.payload.decision!=='rejected'&&!c.outcome).length;
  el('import-counts').replaceChildren(...(run?[['Listings found',run.counts?.fetched||0],['Awaiting review',pending],['Approved',approved],['Not suitable',run.counts?.rejected||0]]:[]).map(([k,v])=>node('span',`${k}: ${v}`)));
  el('run-status').textContent=run?`${batchLabels[run.status]||'Status unavailable'}. ${run.status==='bounded'?'The search limit was reached, so this batch is a sample of available jobs. ':''}${['partial','failed'].includes(run.status)?'This batch cannot be published. Select Find new listings to try again. ':''}${run.status==='completed'&&run.counts?.eligible===0&&run.counts?.uncertain===0?'No suitable listings were found. Try finding a new batch.':''}`:'Choose a saved batch to see its listings.';
  el('publish-btn').disabled=!publishing||!run||!['completed','bounded'].includes(run.status)||!approved;
  el('publish-help').textContent=!publishing?'Publishing is not available yet. Your reviews can still be saved. The site owner needs to finish enabling publishing.':!run?'Choose a batch above to see what is ready to publish.':!['completed','bounded'].includes(run.status)?'This search did not finish successfully. Find a new batch before publishing.':!approved?'No approved listings yet. Review a listing below, confirm permission to display it, and select Approve for publication.':`${approved} approved listing${approved===1?' is':'s are'} ready for final checks. Click Publish approved listings to make eligible listings visible in InternMatch.`;
}
async function refresh(){
  const data=await request();runs=data.runs;publishing=data.publishingEnabled;
  el('configuration').textContent=`Searching in ${data.config.countries.map(c=>c.name).join(', ')} for ${data.config.roleFamilies.join(', ')} opportunities.`;
  el('key-status').textContent=`${data.keyConfigured?'Job search is connected.':'Job search is not connected. Ask the site owner to configure the JSearch connection.'} ${publishing?'Publishing is enabled. Nothing goes live until you publish.':'Publishing is currently turned off.'}`;
  el('preview-btn').disabled=!data.keyConfigured;el('expire-btn').disabled=!publishing;
  el('run-selector').replaceChildren(node('option','Choose a batch'));
  el('run-selector').firstChild.value='';
  runs.forEach(r=>{const o=node('option',`Batch ${r.run_id} · ${new Date(r.created_at).toLocaleString()} · ${batchLabels[r.status]||'Status unavailable'}`);o.value=r.run_id;el('run-selector').append(o);});
  if(runId)el('run-selector').value=runId;summary(runs.find(r=>r.run_id===runId));
}
async function loadRun(id){runId=Number(id)||null;candidates=runId?(await request('/'+runId)).candidates:[];summary(runs.find(r=>r.run_id===runId));render();}
function render(){
  const shown=candidates.filter(c=>el('decision-filter').value==='all'||c.payload.decision===el('decision-filter').value);
  el('candidates').replaceChildren();if(!shown.length)el('candidates').append(node('p','No listings in this view.','import-empty'));
  for(const c of shown){
    const p=c.payload,card=node('article',null,'import-card');card.dataset.decision=p.decision;
    const status=c.outcome?(outcomeLabels[c.outcome]||readable(c.outcome)):c.review_status==='approved'?'Approved — awaiting publication':c.review_status==='rejected'?'Rejected by reviewer':p.decision==='rejected'?'Not suitable for publication':p.decision==='review'?'Needs extra checks':'Awaiting your review';
    card.append(node('span',status,'import-badge'),node('h3',p.job?.title||'Job details unavailable'),node('p',`${p.job?.company||'Unknown employer'} · ${p.job?.location||'Unknown location'}`));
    card.append(node('p',[...(p.reasons||[]),...(p.decision==='rejected'?[]:p.unknown||[])].map(x=>reasonLabels[x]||readable(x)).join(' ')||'Passed the initial checks. Please verify the details and permission to display this listing before approving it.'));
    if(p.source){
      card.append(node('p',`Source: ${p.source.publisher||'JSearch'} · Found ${new Date(p.source.retrieved_at).toLocaleString()}`));
      if(p.source.availability==='expiration_unknown')card.append(node('p','No closing date was provided. Check the original listing is still accepting applications.','import-muted'));
      const url=p.source.application_url;
      if(/^https?:\/\//i.test(url||'')){const a=node('a','View original listing ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';card.append(a);}
    }
    const detail=node('details');detail.append(node('summary','Requirements and proposed changes'));
    detail.append(node('h4','Required and preferred skills'));
    const list=node('ul');for(const s of p.skills||[])list.append(node('li',`${s.skill_name} — ${s.is_required?'Required':'Preferred'}: ${s.evidence}`));detail.append(list);
    if(!p.skills?.length)detail.append(node('p','No skills could be matched to the InternMatch skills list. A compatibility score will not be shown.'));
    detail.append(node('h4','Other requirements to check'));
    for(const u of p.unassessed||[])detail.append(node('p',`${u.text} — ${u.reason}`));
    if(p.previous){detail.append(node('h4','Current listing'),listingDetails(p.previous.job||p.previous));}
    detail.append(node('h4','Details to publish'),listingDetails(p.job));card.append(detail);
    if(p.decision!=='rejected'&&!c.outcome){
      const edit=node('details');edit.append(node('summary','Edit job details'),node('p','Only make corrections supported by the original listing or employer.'));
      const fields={};
      for(const [key,label] of Object.entries({title:'Job title',company:'Employer',location:'Location',job_type:'Job type',industry:'Industry',deadline:'Closing date',description:'Description'})){
        const field=node(key==='description'?'textarea':key==='job_type'?'select':'input');field.className='form-control';
        if(key==='job_type')for(const type of ['Internship','Full-Time','Part-Time']){const o=node('option',type);o.value=type;field.append(o);}
        if(key==='deadline')field.type='date';field.value=p.job?.[key]||'';fields[key]=field;
        const labelNode=node('label',label);labelNode.append(field);edit.append(labelNode);
      }
      card.append(edit);
      const noteLabel=node('label','What did you check?');const note=node('textarea');note.className='form-control';note.value=c.review_note||'';note.placeholder='Explain how you checked eligibility and permission to display the listing. Include supporting details.';noteLabel.append(note);card.append(noteLabel);
      const resolved=node('input');resolved.type='checkbox';resolved.checked=c.eligibility_resolved===true;
      if(p.decision==='review'){const label=node('label');label.append(resolved,document.createTextNode(' I checked the concerns above and confirmed this job is suitable for students or recent graduates.'));card.append(label);}
      const rightsLabel=node('label');const rights=node('input');rights.type='checkbox';rights.checked=c.rights_confirmed;rightsLabel.append(rights,document.createTextNode(' I confirmed that InternMatch has permission to store and display this listing.'));card.append(rightsLabel);
      const feedback=node('p',null,'import-review-feedback');feedback.setAttribute('role','status');card.append(feedback);
      for(const [label,approve] of [['Approve for publication',true],['Reject listing',false]]){
        const btn=node('button',label,'btn '+(approve?'btn-primary':'btn-outline'));btn.disabled=!['completed','bounded'].includes(runs.find(r=>r.run_id===runId)?.status);
        btn.onclick=async()=>{btn.disabled=true;try{if(approve&&(!rights.checked||note.value.trim().length<10||(p.decision==='review'&&!resolved.checked)))throw new Error('Resolve eligibility concerns, confirm source rights and provide a review note of at least 10 characters.');await request('/review',{candidate_id:c.candidate_id,approve,note:note.value,rights_confirmed:rights.checked,eligibility_resolved:resolved.checked,job:{...p.job,...Object.fromEntries(Object.entries(fields).map(([key,field])=>[key,field.value||null]))}});message(approve?'Listing approved. It is not live yet. Use Publish approved listings when you are ready.':'Listing rejected. It will not be published.');await loadRun(runId);}catch(e){feedback.textContent=e.message;btn.disabled=false;}};card.append(btn);
      }
    }
    el('candidates').append(card);
  }
}
document.addEventListener('DOMContentLoaded',async()=>{
  if(!await requireAuth('Admin'))return;
  el('logout-btn').onclick=handleLogout;el('decision-filter').onchange=render;
  el('run-selector').onchange=()=>loadRun(el('run-selector').value).catch(e=>message(e.message));
  el('preview-btn').onclick=async()=>{el('preview-btn').disabled=true;message('Finding jobs… This may take a moment. Nothing will be published.');try{const r=await request('/preview',{});runId=r.run_id;await refresh();await loadRun(runId);message(r.status==='failed'||r.status==='partial'?'The search did not finish. Find a new batch before publishing.':'Listings are ready for review. Check each job below before approving it.');}catch(e){message(e.message);}finally{el('preview-btn').disabled=false;}};
  el('publish-btn').onclick=async()=>{el('publish-btn').disabled=true;try{const r=await request('/publish',{run_id:runId});message('Publication complete. '+Object.entries(r.result||{}).filter(([key])=>outcomeLabels[key]).map(([key,value])=>`${outcomeLabels[key]}: ${value}`).join(' · '));await refresh();await loadRun(runId);}catch(e){message(e.message);summary(runs.find(r=>r.run_id===runId));}};
  el('expire-btn').onclick=async()=>{try{const r=await request('/expire',{});message(`${r.result} listings closed. Saved jobs and application history are kept.`);}catch(e){message(e.message);}};
  try{await refresh();}catch(e){message(e.message);el('configuration').textContent='We could not load the search settings.';}
});
