'use strict';
const crypto = require('node:crypto');
const defaultConfig = require('./config.json');
const str = v => typeof v === 'string' ? v.trim() : '';
const norm = v => str(v).toLowerCase().replace(/\s+/g, ' ');
const families = {
  computing: /\b(software|developer|programmer|computing|information technology|data analyst|data science|data engineer|cybersecurity|IT support|IT infrastructure|network engineer|web design|UI\/UX)\b/i,
  engineering: /\b(engineer(?:ing)?|manufacturing|mechanical|electrical|electronics|civil engineering|industrial|quality assurance)\b/i,
  business: /\b(business|finance|accounting|accountant|marketing|human resources|logistics|supply chain|sales|operations|management trainee)\b/i
};
function safeUrl(value) {
  try {
    const u = new URL(str(value));
    if (!['https:','http:'].includes(u.protocol) || u.username || u.password || !u.hostname.includes('.') || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)) return null;
    return u.href;
  } catch { return null; }
}
function canonical(value) {
  const valid = safeUrl(value); if (!valid) return null;
  const u = new URL(valid); u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid|fbclid)/i.test(k)) u.searchParams.delete(k);
  u.searchParams.sort(); return u.href.replace(/\/$/, '');
}
function identity(job) { return [job.title,job.company,job.location].map(norm).join('|'); }
const aliases = {'Git/Version Control':['git','version control'], 'Excel':['microsoft excel'], 'Communication':['communication skills'], 'Node.js':['nodejs'], 'HTML/CSS':['html and css']};
function mentioned(text, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(text);
}
function extractSkills(description, catalogue) {
  const mapped = new Map(), unassessed = [];
  let section = null;
  // Only explicit qualification sections or explicit requirement language count.
  for (const raw of description.split(/\n|(?<=[.!?])\s+/)) {
    const line = raw.trim(); if (!line) continue;
    if (/^(responsibilities|duties|what you.ll do|benefits|about us)\b/i.test(line)) { section = null; continue; }
    if (/^(preferred|nice.to.have|desirable)\b/i.test(line)) section = 'preferred';
    else if (/^(requirements|qualifications|what you.ll (need|bring)|essential|required skills)\b/i.test(line)) section = 'required';
    const pref = /\b(preferred|nice.to.have|advantage|desirable|a plus|optional)\b/i.test(line);
    const required = /\b(must|required|essential|proficien(?:t|cy) in)\b/i.test(line);
    if (!section && !pref && !required) continue;
    if (/\b(or|either|not required|not essential)\b/i.test(line)) { unassessed.push({text:line,reason:'Alternative or negated requirement; not represented by the scorer'}); continue; }
    let hits = 0;
    for (const skill of catalogue) {
      if (!Number.isSafeInteger(Number(skill.skill_id))) continue;
      if(catalogue.filter(s=>norm(s.skill_name)===norm(skill.skill_name)).length>1){
        if(mentioned(line,str(skill.skill_name)))unassessed.push({text:line,reason:'Ambiguous catalogue name; administrator review required'});
        continue;
      }
      if ([skill.skill_name,...(aliases[skill.skill_name] || [])].some(name=>mentioned(line,name))) {
        // Short catalogue names R / Go are too ambiguous without explicit language context.
        if (/^(r|go)$/i.test(skill.skill_name) && !/\b(programming|language|golang)\b/i.test(line)) continue;
        const is_required = !(pref || section === 'preferred');
        const old = mapped.get(skill.skill_id);
        if (old && old.is_required !== is_required) { mapped.delete(skill.skill_id); unassessed.push({text:line,reason:'Conflicting required/preferred evidence',skill_id:skill.skill_id}); continue; }
        if (unassessed.some(x=>x.skill_id===skill.skill_id)) continue;
        mapped.set(skill.skill_id,{skill_id:Number(skill.skill_id),skill_name:skill.skill_name,is_required,evidence:line}); hits++;
      }
    }
    if (!hits || /\b(cgpa|degree|diploma|language|english|malay|visa|citizen|right to work|months|years|availability)\b/i.test(line)) unassessed.push({text:line,reason:'Not fully assessed by catalogue skill scoring'});
  }
  return {skills:[...mapped.values()],unassessed};
}
function normalize(raw, catalogue, config = defaultConfig, now = new Date()) {
  const reasons = [], unknown = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {decision:'rejected',reasons:['malformed_record'],unknown:[],job:null};
  const title = str(raw.job_title), company = str(raw.employer_name), description = str(raw.job_description);
  const external_id = str(raw.job_id);
  const country = str(raw.job_country).toLowerCase();
  const location = str(raw.job_location) || [raw.job_city,raw.job_state,raw.job_country].map(str).filter(Boolean).join(', ');
  const direct = (Array.isArray(raw.apply_options)?raw.apply_options:[]).find(x=>x && x.is_direct===true && safeUrl(x.apply_link));
  const application_url = safeUrl(direct?.apply_link || raw.job_apply_link);
  const source_url = safeUrl(raw.job_google_link) || safeUrl(raw.job_apply_link);
  if (!external_id || external_id.length>1000) reasons.push('missing_or_invalid_provider_id');
  if (!title || !company || !description || !location || title.length>150 || company.length>150 || location.length>100 || description.length>100000) unknown.push('missing_or_oversized_publication_fields');
  if (!application_url || !source_url) unknown.push('missing_safe_source_or_application_url');
  const allowed = config.countries.some(c=>c.code===country || norm(c.name)===country);
  if (!country) unknown.push('unknown_country'); else if (!allowed) reasons.push('outside_supported_countries');
  if (config.regions.length && !config.regions.some(r=>norm(location).includes(norm(r)))) unknown.push('region_not_confirmed');
  if (raw.job_is_remote===true && !new RegExp(`(?:based in|reside in|remote (?:in|from)|work from)\\s+(?:${config.countries.map(c=>c.name).join('|')})`, 'i').test(description)) unknown.push('remote_applicant_location_unconfirmed');
  const role_family = config.roleFamilies.find(f=>families[f]?.test(title)) || null;
  if (!role_family) unknown.push('role_field_unconfirmed');
  const entry = /\b(intern(?:ship)?|graduate|entry.level|junior|trainee|apprentice)\b/i.test(title) || /\b(fresh graduates? (?:are )?(?:welcome|encouraged)|no (?:prior )?experience (?:is )?required)\b/i.test(description);
  if (/\b(senior|sr\.?|principal|lead|director|head|chief|manager|supervisor)\b/i.test(title) && !/\b(management trainee)\b/i.test(title)) reasons.push('senior_or_management_role');
  if (!entry) unknown.push('entry_level_not_confirmed');
  const experience = [];
  for (const line of description.split(/\n|(?<=[.!?])\s+/)) {
    const m = line.match(/(?<![\d.])(\d+(?:\.\d+)?)\s*(?:(?:[-–]|to)\s*\d+(?:\.\d+)?|\+)?\s*years?(?:\s+of)?\s+(?:\w+\s+){0,3}experience/i)
      || line.match(/experience\s*:\s*(?:minimum\s*)?(\d+(?:\.\d+)?)\s*(?:\+|(?:[-–]|to)\s*\d+(?:\.\d+)?)?\s*years?/i);
    if (m && !/preferred|advantage|plus|not required|optional/i.test(line)) {
      if (/must|required|minimum|at least|essential/i.test(line)) experience.push(Number(m[1]));
      else unknown.push('ambiguous_experience_requirement');
    }
    if(!m && /\bexperience\b/i.test(line) && /\byears?\b/i.test(line) && !/preferred|advantage|optional/i.test(line))unknown.push('ambiguous_experience_requirement');
  }
  const minimum = experience.length ? Math.max(...experience) : null;
  if (minimum>=3) {
    if (/fresh graduates? (?:are )?(?:welcome|encouraged)|no (?:prior )?experience (?:is )?required/i.test(description)) unknown.push('conflicting_experience_evidence');
    else reasons.push('incompatible_required_experience');
  } else if (minimum>1) unknown.push('experience_above_one_year_review');
  if (raw.required_experience_years!=null && minimum===null) unknown.push('provider_experience_not_supported_by_text');
  let expires_at = null;
  if (raw.job_offer_expiration_datetime_utc) {
    const date = new Date(raw.job_offer_expiration_datetime_utc);
    if (Number.isNaN(date.valueOf())) unknown.push('invalid_expiration'); else expires_at = date.toISOString();
  }
  if (expires_at && new Date(expires_at)<=now) reasons.push('expired');
  if (raw.job_is_expired===true || /\b(this (?:job|position|vacancy) (?:has expired|is closed)|no longer accepting applications)\b/i.test(description)) reasons.push('withdrawn');
  const employment = str(raw.job_employment_type).replace(/[-_\s]/g,'').toUpperCase();
  const job_type = /\bintern(?:ship)?\b/i.test(title) || employment==='INTERN' ? 'Internship' : employment==='FULLTIME' ? 'Full-Time' : employment==='PARTTIME' ? 'Part-Time' : null;
  if (!job_type) unknown.push('employment_type_unknown');
  const extracted = extractSkills(description,catalogue);
  return {external_id,decision:reasons.length?'rejected':unknown.length?'review':'eligible',reasons:[...new Set(reasons)],unknown:[...new Set(unknown)],
    job:{title,company,description,job_type,location,industry:str(raw.industry)||null,deadline:expires_at?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(expires_at)):null},
    skills:extracted.skills,unassessed:extracted.unassessed,
    source:{provider:'jsearch',external_id,publisher:str(raw.job_publisher)||'Unknown publisher',source_url,application_url,
      application_is_direct:!!direct || raw.job_apply_is_direct===true,retrieved_at:now.toISOString(),expires_at,country,role_family,minimum_experience_years:minimum,
      availability:expires_at?'explicit_expiration':'expiration_unknown',fingerprint:crypto.createHash('sha256').update(JSON.stringify(raw)).digest('hex')}};
}
function classifyBatch(records,catalogue,existing=[],config=defaultConfig,now=new Date()) {
  const seen = new Set();
  return records.map(raw=>{
    const c=normalize(raw,catalogue,config,now); if (!c.job) return c;
    const keys=[c.external_id && 'id:'+c.external_id,'identity:'+identity(c.job)];
    if (keys.some(k=>k&&seen.has(k))) {c.decision='rejected';c.reasons.push('duplicate_in_batch');}
    keys.filter(Boolean).forEach(k=>seen.add(k));
    const exact=existing.find(j=>j.external_metadata?.provider==='jsearch' && j.external_metadata.external_id===c.external_id);
    const duplicate=existing.find(j=>identity(j)===identity(c.job) ||
      (canonical(j.external_metadata?.application_url) && canonical(j.external_metadata.application_url)===canonical(c.source.application_url) && norm(j.title)===norm(c.job.title)) ||
      (norm(j.title)===norm(c.job.title) && c.source.application_url && str(j.description).includes(c.source.application_url)));
    c.existing_job_id=(exact||duplicate)?.job_posting_id||null;
    c.action=exact?'update':duplicate?'duplicate':'insert';
    if (!exact && duplicate) {c.decision='rejected';c.reasons.push('existing_manual_or_legacy_listing');}
    c.previous=exact?{title:exact.title,company:exact.company,description:exact.description,location:exact.location,job_type:exact.job_type,industry:exact.industry,deadline:exact.deadline,status:exact.status}:null;
    return c;
  });
}
module.exports={normalize,classifyBatch,extractSkills,safeUrl,canonical,identity,defaultConfig};
