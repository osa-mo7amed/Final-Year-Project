// ============================================================================
// InternMatch — Student Dashboard Controller (dashboard.js)
// Implements FR-4 / UC-04: Personalized Ranked Recommendations
// ============================================================================

let currentUserId = null;
let currentProfile = null;
let userSkillIds = [];
let rankedJobs = [];

document.addEventListener('DOMContentLoaded', async () => {
  const authContext = await requireAuth();
  if (!authContext) return;

  currentUserId = authContext.session.user.id;
  await SavedJobs.start(currentUserId);
  await loadUserData();
  await loadProfileAndSkills();
  await generateAndRenderRecommendations();
  setupDashboardEvents();
});

// ----------------------------------------------------------------------------
// 1. Load User Information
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

// ----------------------------------------------------------------------------
// 2. Load Profile & Skill IDs
// ----------------------------------------------------------------------------
async function loadProfileAndSkills() {
  const { data: profile, error } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('user_id', currentUserId)
    .single();

  if (profile) {
    currentProfile = profile;
    const strength = profile.profile_strength || 0;
    document.getElementById('strength-val').textContent = `${strength}%`;
    document.getElementById('strength-bar').style.width = `${strength}%`;

    // Fetch skills
    const { data: pSkills } = await supabaseClient
      .from('profile_skills')
      .select('skill_id, skills(skill_id, category)')
      .eq('profile_id', profile.profile_id);

    if (pSkills) {
      userSkillIds = pSkills.map(ps => ps.skill_id);
      const completeness = profileStrength(profile,pSkills.map(ps=>ps.skills).filter(Boolean));
      document.getElementById('strength-val').textContent = `${completeness}%`;
      document.getElementById('strength-bar').style.width = `${completeness}%`;
    }
  } else {
    document.getElementById('strength-val').textContent = '15%';
    document.getElementById('strength-bar').style.width = '15%';
  }
}

// ----------------------------------------------------------------------------
// 3. Compute Recommendations & Render Ranked List
// ----------------------------------------------------------------------------
async function generateAndRenderRecommendations() {
  const container = document.getElementById('recommendations-container');
  const incompleteBox = document.getElementById('incomplete-profile-box');

  // Check if profile is empty
  if (!currentProfile || userSkillIds.length === 0) {
    incompleteBox.style.display = 'block';
  } else {
    incompleteBox.style.display = 'none';
  }

  let recommendations;
  try { recommendations = await fetchRecommendations(currentUserId); }
  catch (err) { container.textContent = 'Recommendations could not be loaded. Reload the page to try again.'; return; }

  rankedJobs = recommendations;

  if (recommendations.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align: center; padding: 40px;">
        <h3>No jobs available</h3>
        <p style="margin-top: 8px;">No active jobs with open deadlines are available. Check back later or update your profile while you wait.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = '';
  recommendations.forEach(job => {
    const card = document.createElement('div');
    card.className = 'job-card';

    // Format deadline
    const deadlineText = job.deadline
      ? new Date(job.deadline).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      : 'No deadline listed';

    // Render skill chips
    let skillTagsHtml = '';
    const skillsList = job.matched_skills && job.missing_skills
      ? [...job.matched_skills, ...job.missing_skills]
      : (job.skills || []);

    skillsList.slice(0, 6).forEach(s => {
      skillTagsHtml += `<span class="tag-chip">${escapeHtml(s.skill_name || s)} · ${s.is_required?'Required':'Preferred'}</span>`;
    });

    const assessment = assessmentView(job);

    card.innerHTML = `
      <div class="job-card-header">
        <div>
          <h3 class="job-title">${escapeHtml(job.title)}</h3>
          <div class="job-company">${escapeHtml(job.company)} · ${escapeHtml(job.location)}</div>
        </div>
        <div class="score-badge">
          ${escapeHtml(assessment.label)}<br><small>${escapeHtml(assessment.counts)}</small>
        </div>
      </div>

      <p>${escapeHtml(job.explanation)}</p>
      <div class="tag-container">
        ${skillTagsHtml}
      </div>

      <div class="job-meta-row" style="align-items: center; justify-content: space-between; margin-bottom: 0;">
        <span>${escapeHtml(job.job_type)} · Deadline: ${deadlineText}</span>
        <div class="saved-job-actions">
          <a href="/skill-analysis?job_id=${job.job_posting_id}" class="btn btn-secondary" style="font-size: 0.82rem; padding: 6px 14px;">View skill analysis</a>
          <button class="btn btn-outline view-details-btn" data-id="${job.job_posting_id}" style="font-size: 0.82rem; padding: 6px 14px;">View details</button>
        </div>
      </div>
    `;

    card.querySelector('.job-meta-row > div').prepend(SavedJobs.button(job.job_posting_id));
    if(externalSource(job))card.appendChild(jobSourceNotice(job));
    container.appendChild(card);
  });
}

// ----------------------------------------------------------------------------
// Scoring is authoritative in PostgreSQL; no client fallback.
// ----------------------------------------------------------------------------
// ----------------------------------------------------------------------------
// 5. Job Details Modal & Apply Action
// ----------------------------------------------------------------------------
function setupDashboardEvents() {
  document.getElementById('logout-btn').addEventListener('click', handleLogout);

  const modal = document.getElementById('job-modal');
  const closeModalBtn = document.getElementById('close-modal-btn');
  closeModalBtn.addEventListener('click', () => modal.classList.remove('is-open'));

  // Open modal on click
  document.addEventListener('click', (e) => {
    if (e.target.classList.contains('view-details-btn')) {
      const jobId = parseInt(e.target.getAttribute('data-id'), 10);
      const job = rankedJobs.find(j => j.job_posting_id === jobId);
      if (job) openJobModal(job);
    }
  });

  // Modal Apply action
  document.getElementById('modal-apply-btn').addEventListener('click', async () => {
    const btn = document.getElementById('modal-apply-btn');
    const jobId = btn.getAttribute('data-job-id');
    if (!jobId) return;
    const selectedJob=rankedJobs.find(j=>j.job_posting_id===Number(jobId));
    if(selectedJob && openExternalApplication(selectedJob))return;
    if(selectedJob?.source_lookup_failed){showDashboardToast('Source details could not be verified. Reload and try again.','error');return;}

    btn.disabled = true;
    btn.textContent = 'Recording…';

    const { error } = await supabaseClient
      .from('applications')
      .insert({
        user_id: currentUserId,
        job_posting_id: parseInt(jobId, 10),
        status: 'Submitted'
      });

    if (error) {
      if (error.message.includes('unique') || error.code === '23505') {
        showDashboardToast('You already have an application recorded for this job.', 'info');
      } else {
        showDashboardToast('Your application could not be recorded. Refresh the page to check availability and try again.', 'error');
      }
    } else {
      showDashboardToast('Application recorded in InternMatch. This does not send it to the employer.', 'success');
      btn.textContent = 'Application recorded';
      return;
    }

    btn.disabled = false;
    btn.textContent = 'Record application locally';
  });
}

function openJobModal(job) {
  const modal = document.getElementById('job-modal');
  document.getElementById('modal-job-title').textContent = job.title;
  document.getElementById('modal-company').textContent = `${job.company} · ${job.location}`;
  document.getElementById('modal-desc').textContent = job.description;
  document.getElementById('modal-source-notice')?.remove();
  const sourceNotice=jobSourceNotice(job);sourceNotice.id='modal-source-notice';
  document.getElementById('modal-desc').after(sourceNotice);

  const deadlineText = job.deadline
    ? new Date(job.deadline).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'No deadline listed';

  document.getElementById('modal-meta').innerHTML = `
    <span><strong>Type:</strong> ${escapeHtml(job.job_type)}</span>
    <span><strong>Industry:</strong> ${escapeHtml(job.industry || 'General')}</span>
    <span><strong>Deadline:</strong> ${deadlineText}</span>
    <span class="score-badge">${escapeHtml(assessmentView(job).label)}<br><small>${escapeHtml(assessmentView(job).counts)}</small></span>
  `;

  const skillsContainer = document.getElementById('modal-skills');
  skillsContainer.innerHTML = '';
  const skillsList = job.skills || [...(job.matched_skills || []), ...(job.missing_skills || [])];
  skillsList.forEach(s => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.textContent = `${s.skill_name || s} · ${s.is_required?'Required':'Preferred'}`;
    skillsContainer.appendChild(chip);
  });

  document.getElementById('modal-analysis-link').href = `/skill-analysis?job_id=${job.job_posting_id}`;
  const applyBtn = document.getElementById('modal-apply-btn');
  applyBtn.setAttribute('data-job-id', job.job_posting_id);
  applyBtn.disabled = job.source_lookup_failed && !externalSource(job);
  applyBtn.textContent = externalApplyLabel(job);

  document.getElementById('modal-save-slot').replaceChildren(SavedJobs.button(job.job_posting_id));
  modal.classList.add('is-open');
}

function showDashboardToast(msg, type = 'info') {
  const alertBox = document.getElementById('dashboard-alert');
  alertBox.textContent = msg;
  alertBox.className = `alert-toast alert-toast--${type} is-visible`;
  setTimeout(() => { alertBox.className = 'alert-toast'; }, 4000);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
