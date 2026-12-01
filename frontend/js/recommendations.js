// All production scores and explanations come from the same PostgreSQL RPC.
async function fetchRecommendations(userId) {
  const start = performance.now();
  const {data,error} = await supabaseClient.rpc('calculate_recommendations_for_user', {p_user_id:userId});
  const elapsed = performance.now()-start;
  if (error) throw new Error('Recommendations could not be loaded. Reload the page to try again.');
  window.internmatchLastRecommendationMs = elapsed;
  let sources={};
  if(data?.length){
    const result=await supabaseClient.rpc('get_job_sources',{p_ids:data.map(j=>j.job_posting_id)});
    // Old deployments can still display their existing jobs; external actions fail closed.
    sources=result.error?null:result.data;
  }
  return (data || []).map(job => ({...job,external_metadata:sources?.[job.job_posting_id]||null,source_lookup_failed:sources===null,
    match_score: job.match_score == null ? null : Number(job.match_score),
    skills:[...(job.matched_skills || []),...(job.missing_skills || [])]})).sort(compareAssessments);
}

// Presentation only: scores remain authoritative in PostgreSQL.
function assessmentView(job) {
  const matched = job.matched_skills || [];
  const skills = [...matched, ...(job.missing_skills || [])];
  const required = skills.filter(s => s.is_required).length;
  const preferred = skills.length - required;
  const mr = matched.filter(s => s.is_required).length;
  const mp = matched.length - mr;
  const insufficient = skills.length === 0 || job.match_score == null;
  return {
    insufficient,
    label: insufficient ? 'Insufficient requirements to assess'
      : `${Number(job.match_score).toFixed(2)}% compatibility${required === 0 ? ' — Limited assessment (preferred skills only)' : ''}`,
    counts: `Required: ${mr}/${required} matched${required === 0 ? ' (not listed; unknown)' : ''}. Preferred: ${mp}/${preferred} matched${preferred === 0 ? ' (not listed; unknown)' : ''}.`,
    gapMessage: insufficient ? 'Skill gaps are unknown because no skill requirements are listed for comparison. Review the employer listing.'
      : required === 0 ? 'Only preferred skills were assessed. Required skills and their gaps are unknown. Review the employer listing.'
      : 'All listed skills are in your profile. Other requirements and experience are not assessed. Review the employer listing.'
  };
}

function compareAssessments(a, b) {
  const av = assessmentView(a), bv = assessmentView(b);
  return Number(av.insufficient) - Number(bv.insufficient)
    || (av.insufficient ? 0 : b.match_score - a.match_score);
}

// Shared presentation for dashboard and search; the database score is unchanged.
function jobCardMarkup(job, skills) {
  const assessment=assessmentView(job);
  const ordered=[...skills].sort((a,b)=>Number(b.is_required)-Number(a.is_required));
  const deadline=job.deadline ? `Closes ${new Date(job.deadline+'T00:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}` : 'Closing date not provided';
  const chip=s=>`<span class="tag-chip">${escapeHtml(s.skill_name||s)}<small>${s.is_required?'Required':'Preferred'}</small></span>`;
  return `
    <div class="job-card-header">
      <div class="job-card-identity">
        <h3 class="job-title">${escapeHtml(job.title)}</h3>
        <p class="job-company">${escapeHtml(job.company)}</p>
        <p class="job-card-location">${escapeHtml(job.location)} <span aria-hidden="true">·</span> ${escapeHtml(job.job_type)}</p>
      </div>
      <div class="score-badge">${escapeHtml(assessment.label)}<span class="score-caption">Not a hiring probability</span></div>
    </div>
    <div class="tag-container job-card-skills">${ordered.slice(0,3).map(chip).join('')}${ordered.length>3?`<span class="job-skills-more">+${ordered.length-3} more skills</span>`:''}</div>
    <details class="job-card-disclosure">
      <summary>Skills &amp; compatibility details</summary>
      <p class="job-match-counts">${escapeHtml(assessment.counts)}</p>
      <p>${escapeHtml(job.explanation||assessment.gapMessage)}</p>
      ${ordered.length>3?`<div class="tag-container">${ordered.map(chip).join('')}</div>`:''}
    </details>
    <div class="job-meta-row job-card-footer">
      <span>${escapeHtml(deadline)}</span>
      <div class="saved-job-actions">
        <a href="/skill-analysis?job_id=${job.job_posting_id}" class="btn btn-secondary">View skill analysis</a>
        <button class="btn btn-outline view-details-btn" data-id="${job.job_posting_id}">View details</button>
      </div>
    </div>`;
}

function externalSource(job) {
  if(job.external_metadata)return job.external_metadata;
  const application=job.description?.match(/(?:^|\n)Application URL:\s*(https?:\/\/\S+)/i)?.[1];
  if(!application)return null;
  return {provider:'Reviewed employer listing',application_url:application,application_is_direct:false,
    source_url:job.description.match(/(?:^|\n)Source URL:\s*(https?:\/\/\S+)/i)?.[1],
    retrieved_at:job.description.match(/(?:^|\n)Retrieved:\s*(\S+)/i)?.[1]};
}
function externalApplyLabel(job){const s=externalSource(job);return s?(s.application_is_direct?'Apply on employer website':'Apply on external website'):'Record application locally';}
function openExternalApplication(job){
  const s=externalSource(job);if(!s)return false;
  try{const u=new URL(s.application_url);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)return true;
    window.open(u.href,'_blank','noopener,noreferrer');}catch{}
  return true;
}
function jobSourceNotice(job,compact=false){
  const p=document.createElement('p');p.className='data-notice';const s=externalSource(job);
  if(!s){p.textContent=job.source_lookup_failed?'Source details could not be verified. Reload before recording activity.':'Recording an application here does not send it to an employer.';return p;}
  p.textContent=`External listing · ${s.provider}${s.publisher?' / '+s.publisher:''} · Retrieved ${s.retrieved_at||'date unknown'}. Opening the application website does not submit an application. `;
  try{const u=new URL(s.source_url);if(['https:','http:'].includes(u.protocol)){const a=document.createElement('a');a.href=u.href;a.textContent='View original source';a.target='_blank';a.rel='noopener noreferrer';p.append(a);}}catch{}
  if(s.unassessed?.length){const text=document.createElement('span');text.style.display='block';text.textContent='Unassessed requirements: '+s.unassessed.map(x=>x.text).join(' · ');p.append(text);}
  if(compact){const details=document.createElement('details');details.className='job-card-disclosure job-card-source';const summary=document.createElement('summary');summary.textContent='External listing · Source information';details.append(summary,p);return details;}
  return p;
}
