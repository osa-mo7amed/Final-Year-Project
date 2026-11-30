// ============================================================================
// InternMatch — Skill analysis Controller (skill-analysis.js)
// Implements FR-5 / UC-05: Skill Alignment, Gap Identification & Structured Guidance
// ============================================================================

let currentUserId = null;
let currentProfile = null;
let userSkillIds = [];
let currentJobId = null;
let currentJobData = null;

document.addEventListener('DOMContentLoaded', async () => {
  const authContext = await requireAuth();
  if (!authContext) return;

  currentUserId = authContext.session.user.id;
  await SavedJobs.start(currentUserId);
  await loadUserData();
  await loadProfileAndSkills();

  // Check URL params
  const urlParams = new URLSearchParams(window.location.search);
  const jobIdParam = urlParams.get('job_id');

  if (jobIdParam) {
    currentJobId = Number(jobIdParam);
    await analyzeJob(currentJobId);
  } else {
    await initJobSelector();
  }

  setupEventListeners();
  document.addEventListener('saved-jobs-changed', () => {
    if (!jobIdParam) { ++analysisRequest; initJobSelector(); }
  });
});

// ----------------------------------------------------------------------------
// 1. Load User Details & Profile Skills
// ----------------------------------------------------------------------------
async function loadUserData() {
  const { data: userRow, error } = await supabaseClient
    .from('users')
    .select('full_name, role')
    .eq('id', currentUserId)
    .single();

  if (!error && userRow) {
    document.getElementById('sidebar-user-name').textContent = userRow.full_name || 'Your account';
    document.getElementById('sidebar-user-role').textContent = userRow.role || 'Student';
  }
}

async function loadProfileAndSkills() {
  const { data: profile } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('user_id', currentUserId)
    .single();

  if (profile) {
    currentProfile = profile;
    const { data: pSkills } = await supabaseClient
      .from('profile_skills')
      .select('skill_id, skills (skill_id, skill_name, category)')
      .eq('profile_id', profile.profile_id);

    if (pSkills) {
      userSkillIds = pSkills.map(ps => ps.skill_id);
    }
  }
}

// ----------------------------------------------------------------------------
// 2. Job Selector (if accessed directly)
// ----------------------------------------------------------------------------
async function initJobSelector() {
  const banner = document.getElementById('job-select-banner');
  const select = document.getElementById('job-selector');
  banner.style.display = 'block'; select.disabled = true;
  resetAnalysis('Choose a saved job to compare its skills with your profile.');
  let rows;
  try { rows = await SavedJobs.list(); }
  catch (error) { resetAnalysis('Skill analysis could not be loaded. Reload the page to try again.'); return; }
  select.innerHTML = '<option value="">Choose a saved job…</option>';
  if (!rows.length) {
    document.getElementById('analysis-state').innerHTML = 'No saved jobs yet. <a href="/jobs">Explore jobs</a> to save an opportunity for analysis.';
    return;
  }
  rows.forEach(row => {
    const job = row.job_postings, state = SavedJobs.availability(job);
    const option = document.createElement('option'); option.value = row.job_posting_id;
    option.textContent = job ? `${job.title} — ${job.company} · ${state}` : 'Unavailable listing';
    option.disabled = state !== 'Available'; select.appendChild(option);
  });
  select.disabled = false;
  select.onchange = () => {
    currentJobId = Number(select.value);
    if (currentJobId) analyzeJob(currentJobId); else { ++analysisRequest; resetAnalysis('Choose a saved job to compare its skills with your profile.'); }
  };
  if (!rows.some(row => SavedJobs.availability(row.job_postings) === 'Available')) {
    document.getElementById('analysis-state').innerHTML = 'Your saved jobs are unavailable, closed, or expired. <a href="/jobs">Explore jobs</a> for available opportunities.';
  }
}

let analysisRequest = 0;
function resetAnalysis(message) {
  currentJobData = null;
  document.getElementById('analysis-results').hidden = true;
  document.getElementById('analysis-state').textContent = message;
  document.getElementById('header-job-subtitle').textContent = 'Skill analysis';
  document.getElementById('analysis-save-slot').replaceChildren();
  ['header-apply-btn','bottom-apply-btn'].forEach(id => {
    const button = document.getElementById(id); button.disabled = true; button.textContent = 'Application action';
  });
}

// ----------------------------------------------------------------------------
// 3. Analyze Selected Job Alignment & Gaps
// ----------------------------------------------------------------------------
async function analyzeJob(jobId) {
  const request = ++analysisRequest;
  resetAnalysis('Loading skill analysis…');
  let job;
  try { job = (await fetchRecommendations(currentUserId)).find(j => j.job_posting_id === jobId); }
  catch (error) { if (request === analysisRequest) resetAnalysis('Skill analysis could not be loaded. Reload the page to try again.'); return; }
  if (request !== analysisRequest) return;
  if (!job || SavedJobs.availability(job) !== 'Available') {
    resetAnalysis('This job is unavailable, closed, or expired. Search jobs to find an available listing.');
    return;
  }
  currentJobId = jobId; currentJobData = job;
  document.getElementById('analysis-state').textContent = '';
  document.getElementById('analysis-results').hidden = false;
  document.getElementById('analysis-save-slot').replaceChildren(SavedJobs.button(jobId));
  ['header-apply-btn','bottom-apply-btn'].forEach(id => {document.getElementById(id).disabled = job.source_lookup_failed&&!externalSource(job);document.getElementById(id).textContent=externalApplyLabel(job);});
  document.getElementById('analysis-source-notice')?.remove();
  const sourceNotice=jobSourceNotice(job);sourceNotice.id='analysis-source-notice';
  document.getElementById('analysis-results').prepend(sourceNotice);

  // Header Subtitle
  document.getElementById('header-job-subtitle').textContent =
    `${job.title} · ${job.company}`;

  const deadlineText = job.deadline
    ? new Date(job.deadline).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'No deadline listed';

  document.getElementById('bottom-deadline-text').textContent =
    `Deadline: ${deadlineText} · ${job.company}.`;

  const matchedSkills = job.matched_skills || [];
  const missingSkills = job.missing_skills || [];
  const assessment = assessmentView(job);
  const jobSkillsList = [...matchedSkills,...missingSkills];

  // Update UI Elements
  document.getElementById('analysis-score-num').textContent = assessment.label;
  document.getElementById('analysis-score-num').style.fontSize = assessment.insufficient ? '1.2rem' : '1.6rem';

  const totalJobSkillsCount = jobSkillsList.length;
  const matchedCount = matchedSkills.length;
  const missingCount = missingSkills.length;

  document.getElementById('matched-count-badge').textContent = `(${matchedCount}/${totalJobSkillsCount})`;
  document.getElementById('missing-count-badge').textContent = `(${missingCount}/${totalJobSkillsCount})`;

  const summaryTextEl = document.getElementById('analysis-summary-text');
  summaryTextEl.textContent = `${assessment.counts} ${job.explanation}`;

  // Render Matching skills (✓ Green)
  const matchedListEl = document.getElementById('matched-skills-list');
  matchedListEl.innerHTML = '';
  if (matchedSkills.length === 0) {
    matchedListEl.textContent = assessment.insufficient ? 'No listed skill requirements to compare. Review the job description.' : 'No listed skills match your profile. Review the requirements below or update your profile.';
  } else {
    matchedSkills.forEach(s => {
      const chip = document.createElement('div');
      chip.className = 'tag-chip tag-chip--matched';
      chip.style.fontSize = '0.9rem';
      chip.style.padding = '8px 14px';
      chip.innerHTML = `✓ ${escapeHtml(s.skill_name)} <span style="font-size: 0.75rem; opacity: 0.8;">(${escapeHtml(s.category)} · ${s.is_required ? 'Required' : 'Preferred'})</span>`;
      matchedListEl.appendChild(chip);
    });
  }

  // Render Missing Skills (✕ Red)
  const missingListEl = document.getElementById('missing-skills-list');
  missingListEl.innerHTML = '';
  if (missingSkills.length === 0) {
    missingListEl.textContent = assessment.gapMessage;
  } else {
    missingSkills.forEach(s => {
      const chip = document.createElement('div');
      chip.className = 'tag-chip tag-chip--missing';
      chip.style.fontSize = '0.9rem';
      chip.style.padding = '8px 14px';
      chip.innerHTML = `✕ ${escapeHtml(s.skill_name)} <span style="font-size: 0.75rem; opacity: 0.8;">(${s.is_required ? 'Required' : 'Preferred'})</span>`;
      missingListEl.appendChild(chip);
    });
  }

  // Render Structured Guidance
  renderGuidance(missingSkills, assessment);
}

// ----------------------------------------------------------------------------
// 4. Render Structured Improvement Guidance (Figure 4.7)
// ----------------------------------------------------------------------------
function renderGuidance(missingSkills, assessment) {
  const container = document.getElementById('guidance-container');
  container.innerHTML = '';

  if (missingSkills.length === 0) {
    container.textContent = assessment.gapMessage;
    return;
  }

  missingSkills.forEach(item => {
    const box = document.createElement('div');
    box.className = 'guidance-box';

    const g = item.guidance || {
      learning_direction: `Study core documentation and fundamental concepts for ${item.skill_name}.`,
      practice_area: 'Getting started',
      expected_outcome: `Build a small portfolio project to demonstrate competence in ${item.skill_name}.`,
      recommended_duration: '2-3 weeks'
    };

    box.innerHTML = `
      <div class="guidance-skill-title">${escapeHtml(item.skill_name)} — ${escapeHtml(g.practice_area)}</div>
      <p style="color: var(--text-main); margin-bottom: 8px; font-size: 0.9rem; line-height: 1.5;">
        ${escapeHtml(g.learning_direction)}
      </p>
      <div style="font-size: 0.84rem; color: var(--text-muted); display: flex; gap: 16px; flex-wrap: wrap;">
        <span><strong>Practice goal:</strong> ${escapeHtml(g.expected_outcome)}</span>
        <span><strong>Suggested time:</strong> ${escapeHtml(g.recommended_duration)}</span>
      </div>
    `;

    container.appendChild(box);
  });
}

// ----------------------------------------------------------------------------
// 5. Submit application Handler
// ----------------------------------------------------------------------------
function setupEventListeners() {
  document.getElementById('logout-btn').addEventListener('click', handleLogout);

  const handleApply = async () => {
    if (!currentJobId || !currentJobData) return;
    if(openExternalApplication(currentJobData))return;
    if(currentJobData.source_lookup_failed){showToast('Source details could not be verified. Reload and try again.','error');return;}

    const btns = [document.getElementById('header-apply-btn'), document.getElementById('bottom-apply-btn')];
    btns.forEach(b => { b.disabled = true; b.textContent = 'Recording…'; });

    const { error } = await supabaseClient
      .from('applications')
      .insert({
        user_id: currentUserId,
        job_posting_id: currentJobId,
        status: 'Submitted'
      });

    if (error) {
      if (error.message.includes('unique') || error.code === '23505') {
        showToast('You already have an application recorded for this job.', 'info');
      } else {
        showToast('Your application could not be recorded. Refresh the page to check availability and try again.', 'error');
      }
      btns.forEach(b => { b.disabled = false; b.textContent = 'Record application locally'; });
    } else {
      showToast('Application recorded in InternMatch. This does not send it to the employer.', 'success');
      btns.forEach(b => { b.textContent = 'Application recorded'; });
    }
  };

  document.getElementById('header-apply-btn').addEventListener('click', handleApply);
  document.getElementById('bottom-apply-btn').addEventListener('click', handleApply);
}

function showToast(msg, type = 'info') {
  const alertBox = document.getElementById('analysis-alert');
  alertBox.textContent = msg;
  alertBox.className = `alert-toast alert-toast--${type} is-visible`;
  setTimeout(() => { alertBox.className = 'alert-toast'; }, 4000);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
