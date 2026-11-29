-- Additive upgrade; no existing user, vacancy or application rows are modified.
create table public.saved_jobs (
  user_id uuid not null references public.users(id) on delete cascade,
  job_posting_id bigint not null references public.job_postings(job_posting_id) on delete cascade,
  saved_at timestamptz not null default now(),
  primary key (user_id, job_posting_id)
);
create index saved_jobs_job_idx on public.saved_jobs(job_posting_id);
alter table public.saved_jobs enable row level security;
revoke all on public.saved_jobs from public, anon, authenticated;
grant select, delete on public.saved_jobs to authenticated;
grant insert(user_id, job_posting_id) on public.saved_jobs to authenticated;
create policy saved_jobs_read on public.saved_jobs for select to authenticated
  using (private.actor_active() and user_id = (select auth.uid()));
create policy saved_jobs_insert on public.saved_jobs for insert to authenticated
  with check (private.actor_active() and user_id = (select auth.uid()) and exists (
    select 1 from public.job_postings j where j.job_posting_id = saved_jobs.job_posting_id
      and j.status = 'Active' and (j.deadline is null or j.deadline >= (now() at time zone 'Asia/Kuala_Lumpur')::date)
  ));
create policy saved_jobs_delete on public.saved_jobs for delete to authenticated
  using (private.actor_active() and user_id = (select auth.uid()));
-- Additional read access only. Existing application checks and recommendation
-- RPC availability filters still reject closed/expired listings.
-- Private ownership lookup breaks the jobs -> saves -> jobs RLS recursion on
-- INSERT. It never accepts a user ID and reveals only the caller's own save.
create function private.has_saved_job(p_job_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and private.actor_active() and exists (
    select 1 from public.saved_jobs where user_id = auth.uid() and job_posting_id = p_job_id
  );
$$;
revoke all on function private.has_saved_job(bigint) from public, anon;
grant execute on function private.has_saved_job(bigint) to authenticated;
create policy jobs_saved_read on public.job_postings for select to authenticated
  using (private.has_saved_job(job_posting_id));
