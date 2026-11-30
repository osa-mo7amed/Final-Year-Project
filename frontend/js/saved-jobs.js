// Shared per-page state. Database RLS remains the ownership authority.
const SavedJobs = (() => {
  let userId, ready = false;
  const ids = new Set(), pending = new Set();
  function availability(job, now = new Date()) {
    if (!job) return 'Unavailable';
    if (job.status && job.status !== 'Active') return 'Closed';
    const meta=job.external_metadata;
    if(meta?.expires_at && new Date(meta.expires_at)<=now)return 'Expired';
    if(meta?.valid_until && new Date(meta.valid_until)<=now)return 'Stale — needs review';
    const today = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Kuala_Lumpur', year:'numeric', month:'2-digit', day:'2-digit'}).format(now);
    return job.deadline && job.deadline < today ? 'Expired' : 'Available';
  }
  async function list() {
    const {data, error} = await supabaseClient.from('saved_jobs')
      .select('job_posting_id, saved_at, job_postings(*)').eq('user_id', userId)
      .order('saved_at', {ascending:false});
    if (error) {
      const missingSetup = ['42P01', 'PGRST205'].includes(error.code);
      throw new Error(missingSetup
        ? 'Saved jobs are temporarily unavailable. Try again later.'
        : 'Saved jobs could not be loaded. Try again.');
    }
    return data || [];
  }
  async function init(id) {
    userId = id; ready = false; ids.clear();
    try {
      const rows = await list();
      rows.forEach(row => ids.add(Number(row.job_posting_id)));
      ready = true;
    } finally { refresh(); }
  }
  function refresh() {
    document.querySelectorAll('[data-save-job]').forEach(button => {
      const id = Number(button.dataset.saveJob), saved = ids.has(id);
      button.textContent = saved ? 'Remove saved job' : 'Save job';
      button.setAttribute('aria-pressed', String(saved));
      button.disabled = pending.has(id);
    });
  }
  function button(id) {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'btn btn-outline';
    el.dataset.saveJob = String(id);
    el.textContent = ids.has(Number(id)) ? 'Remove saved job' : 'Save job';
    el.setAttribute('aria-pressed', String(ids.has(Number(id))));
    el.disabled = pending.has(Number(id));
    return el;
  }
  async function toggle(id) {
    id = Number(id);
    if (pending.has(id)) return;
    // A click labelled Save job must save, even when the initial read failed.
    // Refresh first so an existing save is never accidentally removed.
    const recovering = !ready;
    pending.add(id); refresh();
    try {
      if (recovering) {
        await init(userId);
        if (ids.has(id)) {
          document.getElementById('saved-jobs-message')?.remove();
          document.dispatchEvent(new CustomEvent('saved-jobs-changed'));
          return;
        }
      }
      const saved = ids.has(id);
      const query = supabaseClient.from('saved_jobs');
      const {error} = saved
        ? await query.delete().eq('user_id', userId).eq('job_posting_id', id)
        : await query.insert({user_id:userId, job_posting_id:id});
      if (error && !(error.code === '23505' && !saved)) throw new Error('Could not update saved job. Try again.');
      if (saved) ids.delete(id); else ids.add(id);
      document.getElementById('saved-jobs-message')?.remove();
      document.dispatchEvent(new CustomEvent('saved-jobs-changed', {detail:{id, saved:!saved}}));
    } finally { pending.delete(id); refresh(); }
  }
  document.addEventListener('click', async event => {
    const target = event.target.closest('[data-save-job]');
    if (!target) return;
    try { await toggle(target.dataset.saveJob); }
    catch (error) { notify('Saved jobs could not be updated. Try again.'); }
  });
  function notify(message) {
    let el = document.getElementById('saved-jobs-message');
    if (!el) {
      el = document.createElement('p'); el.id = 'saved-jobs-message';
      el.className = 'card'; el.setAttribute('role','status');
      document.querySelector('main .main-content').prepend(el);
    }
    el.textContent = message;
  }
  async function start(id) {
    try { await init(id); document.getElementById('saved-jobs-message')?.remove(); }
    catch (error) {
      notify('Saved jobs could not be loaded. Try again.');
      const retry = document.createElement('button'); retry.className = 'btn btn-outline'; retry.textContent = 'Try again';
      retry.onclick = async () => { retry.remove(); await start(id); document.dispatchEvent(new CustomEvent('saved-jobs-changed')); };
      document.getElementById('saved-jobs-message').append(retry);
    }
  }
  function details(job) {
    const dialog = document.createElement('dialog'); dialog.className = 'card saved-job-dialog';
    const title = document.createElement('h2'); title.textContent = job.title;
    const meta = document.createElement('p'); meta.textContent = `${job.company} · ${job.location} · ${availability(job)}`;
    const description = document.createElement('p'); description.textContent = job.description;
    const close = document.createElement('button'); close.className = 'btn btn-outline'; close.textContent = 'Close'; close.onclick = () => dialog.close();
    dialog.append(title, meta, description, button(job.job_posting_id), close);
    if(typeof jobSourceNotice==='function')dialog.insertBefore(jobSourceNotice(job),close);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog); dialog.showModal();
  }
  async function renderProfile() {
    const container = document.getElementById('saved-jobs-list');
    container.textContent = 'Loading saved jobs…';
    try {
      const rows = await list(); container.replaceChildren();
      if (!rows.length) container.innerHTML = '<p>No saved jobs yet. <a href="/jobs">Explore jobs</a> and select Save job to keep them here. Saving does not submit an application.</p>';
      rows.forEach(row => {
        const job = row.job_postings, state = availability(job);
        const card = document.createElement('article'); card.className = 'job-card';
        const title = document.createElement('h3'); title.textContent = job?.title || 'Unavailable listing';
        const meta = document.createElement('p'); meta.textContent = job ? `${job.company} · ${job.location}` : 'This listing is no longer accessible.';
        const status = document.createElement('p'); status.textContent = state; status.className = 'tag-chip';
        const actions = document.createElement('div'); actions.className = 'saved-job-actions';
        if (job) {
          const view = document.createElement('button'); view.className = 'btn btn-outline'; view.textContent = 'View details'; view.onclick = () => details(job); actions.append(view);
        }
        const analysis = document.createElement(state === 'Available' ? 'a' : 'button');
        analysis.className = 'btn btn-secondary'; analysis.textContent = 'View skill analysis';
        if (state === 'Available') analysis.href = `/skill-analysis?job_id=${row.job_posting_id}`;
        else { analysis.disabled = true; analysis.title = `${state}: analysis unavailable`; }
        actions.append(analysis, button(row.job_posting_id)); card.append(title, meta, status, actions); container.append(card);
      });
    } catch (error) {
      container.textContent = 'Saved jobs could not be loaded. Try again.';
      const retry = document.createElement('button'); retry.className = 'btn btn-outline'; retry.textContent = 'Try again'; retry.onclick = renderProfile; container.append(retry);
    }
  }
  return {start, init, list, button, refresh, toggle, availability, details, renderProfile};
})();
