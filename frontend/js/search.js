// ============================================================================
// InternMatch — Job Search & Multi-Filter Controller (search.js)
// Implements FR-6 / UC-06: Search & Filter Job Listings
// ============================================================================

let currentUserId = null;
let currentProfile = null;
let userSkillIds = [];
let allJobs = [];
let masterSkills = [];
let jobsLoaded = false;

document.addEventListener('DOMContentLoaded', async () => {
  const authContext = await requireAuth();
  if (!authContext) return;

  currentUserId = authContext.session.user.id;
  await SavedJobs.start(currentUserId);
  await loadUserData();
  await loadProfileAndSkills();
  await loadSkillsFilter();
  await fetchAllJobs();
  setupFilterEvents();
});

// ----------------------------------------------------------------------------
// 1. Load User Details & Skills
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
      .select('skill_id')
      .eq('profile_id', profile.profile_id);

    if (pSkills) {
      userSkillIds = pSkills.map(ps => ps.skill_id);
    }
  }
}

// ----------------------------------------------------------------------------
// 2. Load Skills Checklist in Filter Sidebar
// ----------------------------------------------------------------------------
async function loadSkillsFilter() {
  const container = document.getElementById('skills-filter-group');
  const { data, error } = await supabaseClient
    .from('skills')
    .select('skill_id, skill_name, category')
    .order('skill_name', { ascending: true });

  if (!error && data) {
    masterSkills = data;
    container.innerHTML = '';
    // Show top common tech skills first
    data.forEach(s => {
      const label = document.createElement('label');
      label.className = 'filter-checkbox-label';
      label.innerHTML = `<input type="checkbox" name="skillFilter" value="${s.skill_id}" /> ${escapeHtml(s.skill_name)}`;
      container.appendChild(label);
    });
  }
}

// ----------------------------------------------------------------------------
// 3. Fetch All Active Job listings
// ----------------------------------------------------------------------------
async function fetchAllJobs() {
  jobsLoaded = false;
  try {
    allJobs = (await fetchRecommendations(currentUserId)).map(job => ({...job,
      skills_list:job.skills,skill_ids:job.skills.filter(s=>s.is_required).map(s=>s.skill_id)}));
    jobsLoaded = true;
    hideAlert(document.getElementById('search-alert'));
    applyFiltersAndRender();
  } catch (err) {
    allJobs = [];
    const container = document.getElementById('search-results-container');
    const message = document.createElement('p');
    message.textContent = 'Jobs could not be loaded. Try again.';
    const retry = document.createElement('button');
    retry.id = 'retry-search-btn';
    retry.className = 'btn btn-outline';
    retry.textContent = 'Try again';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      await fetchAllJobs();
    });
    container.replaceChildren(message, retry);
    document.getElementById('available-count-badge').textContent = 'Unavailable';
    showToast('Jobs could not be loaded. Try again.','error');
  }
}

// ----------------------------------------------------------------------------
// 4. Multi-Filter & Search Algorithm
// ----------------------------------------------------------------------------
function applyFiltersAndRender() {
  // Filter changes must not turn a failed request into an apparently valid empty/stale feed.
  if (!jobsLoaded) return;
  const searchQuery = document.getElementById('search-input').value.trim().toLowerCase();
  const selectedIndustry = document.getElementById('industry-filter').value;
  const selectedLocation = document.getElementById('location-filter').value;

  const selectedJobTypes = Array.from(
    document.querySelectorAll('input[name="jobType"]:checked')
  ).map(cb => cb.value);

  const selectedSkillIds = Array.from(
    document.querySelectorAll('input[name="skillFilter"]:checked')
  ).map(cb => parseInt(cb.value, 10));

  const filtered = allJobs.filter(job => {
    // 1. Keyword search (Title, Company, Description, or Skills)
    if (searchQuery) {
      const matchTitle = job.title.toLowerCase().includes(searchQuery);
      const matchComp = job.company.toLowerCase().includes(searchQuery);
      const matchDesc = job.description.toLowerCase().includes(searchQuery);
      const matchSkill = job.skills_list.some(s => s.skill_name.toLowerCase().includes(searchQuery));
      if (!matchTitle && !matchComp && !matchDesc && !matchSkill) return false;
    }

    // 2. Industry filter
    if (selectedIndustry && job.industry !== selectedIndustry) {
      return false;
    }

    // 3. Job type filter
    if (selectedJobTypes.length > 0 && !selectedJobTypes.includes(job.job_type)) {
      return false;
    }

    // 4. Location filter
    if (selectedLocation && !job.location.toLowerCase().includes(selectedLocation.toLowerCase())) {
      return false;
    }

    // 5. Skill filter (must include selected skills)
    if (selectedSkillIds.length > 0) {
      const hasAllSelectedSkills = selectedSkillIds.every(sid => job.skill_ids.includes(sid));
      if (!hasAllSelectedSkills) return false;
    }

    return true;
  });

  // Sort by match score descending
  filtered.sort(compareAssessments);

  renderJobResults(filtered);
}

// ----------------------------------------------------------------------------
// 5. Render Job Cards in Search View (Figure 4.8)
// ----------------------------------------------------------------------------
function renderJobResults(jobs) {
  const container = document.getElementById('search-results-container');
  const countBadge = document.getElementById('available-count-badge');
  countBadge.textContent = `${jobs.length} listings available`;

  container.innerHTML = '';

  if (jobs.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align: center; padding: 48px;">
        <h3 style="margin-bottom: 8px;">No jobs match your filters</h3>
        <p style="margin-bottom: 16px;">Try adjusting your keyword search, selecting different job types, or clearing skill filters.</p>
        <button id="clear-all-btn" class="btn btn-outline" style="width: auto;">Clear filters</button>
      </div>
    `;
    document.getElementById('clear-all-btn')?.addEventListener('click', resetFilters);
    return;
  }

  jobs.forEach(job => {
    const card = document.createElement('div');
    card.className = 'job-card';

    card.className = 'job-card job-card-clean';
    card.innerHTML = jobCardMarkup(job, job.skills_list || []);
    const actions = card.querySelector('.saved-job-actions');
    actions.prepend(SavedJobs.button(job.job_posting_id));
    card.querySelector('.view-details-btn').onclick = () => SavedJobs.details(job);
    if(externalSource(job))card.appendChild(jobSourceNotice(job,true));
    container.appendChild(card);
  });
}

// ----------------------------------------------------------------------------
// 6. Event Handlers & Reset
// ----------------------------------------------------------------------------
function setupFilterEvents() {
  document.getElementById('logout-btn').addEventListener('click', handleLogout);
  document.getElementById('search-btn').addEventListener('click', applyFiltersAndRender);
  document.getElementById('apply-filters-btn').addEventListener('click', applyFiltersAndRender);
  document.getElementById('reset-filters-btn').addEventListener('click', resetFilters);

  // Search on enter key
  document.getElementById('search-input').addEventListener('keyup', (e) => {
    if (e.key === 'Enter') applyFiltersAndRender();
  });
}

function resetFilters() {
  document.getElementById('search-input').value = '';
  document.getElementById('industry-filter').value = '';
  document.getElementById('location-filter').value = '';

  document.querySelectorAll('input[name="jobType"]').forEach(cb => {
    cb.checked = false;
  });

  document.querySelectorAll('input[name="skillFilter"]').forEach(cb => {
    cb.checked = false;
  });

  applyFiltersAndRender();
}

function showToast(msg, type = 'info') {
  const alertBox = document.getElementById('search-alert');
  alertBox.textContent = msg;
  alertBox.className = `alert-toast alert-toast--${type} is-visible`;
  setTimeout(() => { alertBox.className = 'alert-toast'; }, 4000);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
