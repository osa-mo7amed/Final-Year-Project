-- Pending review. Do not apply to a shared database without approval.
begin;
-- Source: db/009_job_api_imports.sql
-- Additive upgrade. No API calls and no existing listing/account changes.
alter table public.job_postings add column external_metadata jsonb;
create table private.job_import_settings (singleton boolean primary key default true check(singleton), publication_enabled boolean not null default false);
insert into private.job_import_settings values(true,false);
revoke all on private.job_import_settings from public,anon,authenticated;
create unique index job_external_identity on public.job_postings
  ((external_metadata->>'provider'),(external_metadata->>'external_id')) where external_metadata is not null;

create table public.job_import_runs (
  run_id bigint generated always as identity primary key,
  created_by uuid not null references public.users(id),
  created_at timestamptz not null default now(), finished_at timestamptz,
  status text not null check(status in ('running','completed','bounded','partial','failed')),
  config jsonb not null, error text, requests int not null default 0,
  counts jsonb not null default '{}'
);
create table public.job_import_candidates (
  candidate_id bigint generated always as identity primary key,
  run_id bigint not null references public.job_import_runs(run_id),
  payload jsonb not null,
  review_status text not null default 'pending' check(review_status in ('pending','approved','rejected')),
  review_note text, reviewed_by uuid references public.users(id), reviewed_at timestamptz,
  rights_confirmed boolean not null default false,
  outcome text, job_posting_id bigint references public.job_postings(job_posting_id)
);
create index import_candidates_run on public.job_import_candidates(run_id,candidate_id);
create index import_candidates_job on public.job_import_candidates(job_posting_id);
create table public.job_import_sources (
  provider text not null, external_id text not null,
  job_posting_id bigint not null unique references public.job_postings(job_posting_id),
  last_snapshot jsonb not null, last_seen_at timestamptz not null,
  primary key(provider,external_id)
);
create table public.job_import_budget (month date primary key, used int not null default 0);
do $$ declare t text; begin
  foreach t in array array['job_import_runs','job_import_candidates','job_import_sources','job_import_budget'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy admin_read on public.%I for select to authenticated using(public.is_admin())',t);
  end loop;
end $$;

create function private.import_available(meta jsonb) returns boolean
language sql stable security invoker set search_path='' as $$
  select meta is null or (
    coalesce((meta->>'expires_at')::timestamptz,'infinity')>now()
    and coalesce((meta->>'valid_until')::timestamptz,'infinity')>now()
    and coalesce(meta->>'availability','') not in ('withdrawn','expired'));
$$;
revoke all on function private.import_available(jsonb) from public,anon;
grant execute on function private.import_available(jsonb) to authenticated;
-- Also constrain recommendations, since saved-job ownership permits reading closed rows.
do $$ declare d text; begin
  d:=pg_get_functiondef('public.calculate_recommendations_for_user(uuid)'::regprocedure);
  d:=replace(d,'where j.status=''Active''','where private.import_available(j.external_metadata) and j.status=''Active''');
  execute d;
end $$;
drop policy jobs_read on public.job_postings;
create policy jobs_read on public.job_postings for select to authenticated using(private.actor_active() and
  (public.is_admin() or (status='Active' and private.import_available(external_metadata)
    and (deadline is null or deadline >= (now() at time zone 'Asia/Kuala_Lumpur')::date))));
-- Application owners retain read access after expiration without gaining application rights.
create function private.has_job_application(p_job_id bigint) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and private.actor_active() and exists
    (select 1 from public.applications where user_id=auth.uid() and job_posting_id=p_job_id);
$$;
revoke all on function private.has_job_application(bigint) from public,anon;
grant execute on function private.has_job_application(bigint) to authenticated;
create policy jobs_application_read on public.job_postings for select to authenticated using(private.has_job_application(job_posting_id));
drop policy saved_jobs_insert on public.saved_jobs;
create policy saved_jobs_insert on public.saved_jobs for insert to authenticated with check(
  private.actor_active() and user_id=auth.uid() and exists(select 1 from public.job_postings j
    where j.job_posting_id=saved_jobs.job_posting_id and j.status='Active' and private.import_available(j.external_metadata)
    and (j.deadline is null or j.deadline >= (now() at time zone 'Asia/Kuala_Lumpur')::date)));
-- External clicks cannot be recorded as submitted applications, even through direct REST.
drop policy applications_submit on public.applications;
create policy applications_submit on public.applications for insert to authenticated with check(
  private.actor_active() and user_id=auth.uid() and status='Submitted' and exists (
    select 1 from public.job_postings j where j.job_posting_id=applications.job_posting_id and j.status='Active'
    and j.external_metadata is null and j.description !~* 'Application URL: https?://'
    and (j.deadline is null or j.deadline >= (now() at time zone 'Asia/Kuala_Lumpur')::date)));

create function private.import_snapshot(p_id bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('job',jsonb_build_object('title',j.title,'company',j.company,'description',j.description,
    'job_type',j.job_type,'location',j.location,'industry',j.industry,'deadline',j.deadline,'status',j.status),
    'skills',coalesce((select jsonb_agg(jsonb_build_object('skill_id',s.skill_id,'is_required',s.is_required) order by s.skill_id)
      from public.job_skills s where s.job_posting_id=j.job_posting_id),'[]'))
  from public.job_postings j where j.job_posting_id=p_id;
$$;
revoke all on function private.import_snapshot(bigint) from public,anon,authenticated;

create function public.start_job_import(p_config jsonb) returns bigint
language plpgsql security definer set search_path='' as $$
declare rid bigint; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  update public.job_import_runs set status='failed',error='interrupted_run',finished_at=now()
    where status='running' and created_at<now()-interval '10 minutes';
  insert into public.job_import_runs(created_by,status,config) values(auth.uid(),'running',p_config) returning run_id into rid;
  return rid;
end $$;
create function public.reserve_job_import_request(p_run_id bigint,p_limit int) returns void
language plpgsql security definer set search_path='' as $$
declare m date := date_trunc('month',now() at time zone 'UTC')::date; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if not exists(select 1 from public.job_import_runs where run_id=p_run_id and status='running' and created_by=auth.uid()) then raise exception 'Run unavailable'; end if;
  insert into public.job_import_budget(month) values(m) on conflict do nothing;
  update public.job_import_budget set used=used+1 where month=m and used<least(greatest(p_limit,0),150);
  if not found then raise exception 'Monthly request budget exhausted'; end if;
  update public.job_import_runs set requests=requests+1 where run_id=p_run_id;
end $$;
create function public.finish_job_import(p_run_id bigint,p_status text,p_error text,p_candidates jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare c jsonb; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  perform 1 from public.job_import_runs where run_id=p_run_id and status='running' and created_by=auth.uid() for update;
  if not found then raise exception 'Run unavailable'; end if;
  if p_status not in ('completed','bounded','partial','failed') or jsonb_typeof(p_candidates)<>'array' or jsonb_array_length(p_candidates)>1000 then raise exception 'Invalid result'; end if;
  for c in select value from jsonb_array_elements(p_candidates) loop
    insert into public.job_import_candidates(run_id,payload) values(p_run_id,c);
  end loop;
  update public.job_import_runs set status=p_status,error=p_error,finished_at=now(),counts=jsonb_build_object(
    'fetched',jsonb_array_length(p_candidates),
    'eligible',(select count(*) from jsonb_array_elements(p_candidates) x where x->>'decision'='eligible'),
    'uncertain',(select count(*) from jsonb_array_elements(p_candidates) x where x->>'decision'='review'),
    'rejected',(select count(*) from jsonb_array_elements(p_candidates) x where x->>'decision'='rejected')) where run_id=p_run_id;
end $$;
create function public.review_job_import(p_candidate_id bigint,p_approve boolean,p_note text,p_rights_confirmed boolean,p_job jsonb default null) returns void
language plpgsql security definer set search_path='' as $$
declare c public.job_import_candidates; j jsonb; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into c from public.job_import_candidates where candidate_id=p_candidate_id for update;
  if not found or c.outcome is not null then raise exception 'Candidate unavailable'; end if;
  if not exists(select 1 from public.job_import_runs where run_id=c.run_id and status in ('completed','bounded')) then raise exception 'Incomplete imports cannot be approved'; end if;
  if p_approve and (c.payload->>'decision'='rejected' or not p_rights_confirmed or length(btrim(p_note))<10) then raise exception 'Resolve eligibility and confirm source rights with a review note'; end if;
  j:=coalesce(p_job,c.payload->'job');
  if p_approve and (coalesce(j->>'title','')='' or length(j->>'title')>150 or coalesce(j->>'company','')='' or length(j->>'company')>150 or
    coalesce(j->>'description','')='' or coalesce(j->>'location','')='' or length(j->>'location')>100 or coalesce(j->>'job_type','') not in ('Internship','Full-Time','Part-Time')) then raise exception 'Publication fields incomplete'; end if;
  update public.job_import_candidates set payload=jsonb_set(payload,'{job}',j),review_status=case when p_approve then 'approved' else 'rejected' end,
    rights_confirmed=p_rights_confirmed,review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where candidate_id=p_candidate_id;
end $$;

create function public.publish_job_import(p_run_id bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.job_import_candidates; src public.job_import_sources; j jsonb; meta jsonb; sk jsonb; jid bigint; result text; is_closure boolean; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if not (select publication_enabled from private.job_import_settings where singleton) then raise exception 'Publication disabled pending deployment review'; end if;
  -- Serializes import writers, including cross-process requests and duplicate previews.
  perform pg_advisory_xact_lock(972631);
  perform 1 from public.job_import_runs where run_id=p_run_id and status in ('completed','bounded') for update;
  if not found then raise exception 'Only complete previews can publish'; end if;
  for c in select * from public.job_import_candidates where run_id=p_run_id and outcome is null order by candidate_id for update loop
    j:=c.payload->'job'; meta:=c.payload->'source'; jid:=null; result:=null;
    is_closure:=coalesce(c.payload->'reasons','[]') ?| array['expired','withdrawn'];
    if not is_closure and (c.review_status<>'approved' or not c.rights_confirmed) then continue; end if;
    select * into src from public.job_import_sources where provider='jsearch' and external_id=meta->>'external_id' for update;
    if found then
      jid:=src.job_posting_id;
      perform 1 from public.job_postings where job_posting_id=jid for update;
      if (meta->>'retrieved_at')::timestamptz < src.last_seen_at then result:='skipped_older_preview';
      elsif is_closure then
        -- Closure is availability metadata, not an overwrite of administrator content.
        update public.job_postings set status='Closed',external_metadata=external_metadata||jsonb_build_object('availability',case when c.payload->'reasons' ? 'expired' then 'expired' else 'withdrawn' end) where job_posting_id=jid;
        result:='closed';
      elsif private.import_snapshot(jid) is distinct from src.last_snapshot or exists(select 1 from public.job_postings where job_posting_id=jid and status='Closed') then result:='conflict_admin_edit_or_archived';
      end if;
    elsif is_closure then continue;
    else
      -- Recheck legacy/manual identity at commit time. Shared career-page URLs alone are not identities.
      select p.job_posting_id into jid from public.job_postings p where
        (lower(btrim(p.title))=lower(btrim(j->>'title')) and lower(btrim(p.company))=lower(btrim(j->>'company')) and lower(btrim(p.location))=lower(btrim(j->>'location')))
        or (lower(btrim(p.title))=lower(btrim(j->>'title')) and nullif(meta->>'application_url','') is not null and strpos(p.description,meta->>'application_url')>0)
        limit 1;
      if found then result:='duplicate_existing_preserved'; end if;
    end if;
    if result is null then
      if coalesce(meta->>'provider','')<>'jsearch' or coalesce(meta->>'external_id','')='' or
        coalesce(meta->>'application_url','')!~'^https?://' or coalesce(meta->>'source_url','')!~'^https?://' then raise exception 'Missing provenance'; end if;
      if (meta->>'retrieved_at')::timestamptz<now()-interval '24 hours' or
        (meta->>'expires_at')::timestamptz<=now() or (j->>'deadline')::date<(now() at time zone 'Asia/Kuala_Lumpur')::date then
        result:='stale_preview_refresh_required';
      else
        meta:=meta||jsonb_build_object('valid_until',least(coalesce((meta->>'expires_at')::timestamptz,'infinity'),(meta->>'retrieved_at')::timestamptz+interval '14 days'),
          'unassessed',c.payload->'unassessed','skill_evidence',c.payload->'skills');
        if jid is null then
          insert into public.job_postings(title,company,description,job_type,location,industry,deadline,status,created_by,external_metadata)
          values(j->>'title',j->>'company',j->>'description',(j->>'job_type')::public.job_type,j->>'location',j->>'industry',(j->>'deadline')::date,'Active',auth.uid(),meta)
          returning job_posting_id into jid; result:='imported';
        else
          update public.job_postings set title=j->>'title',company=j->>'company',description=j->>'description',job_type=(j->>'job_type')::public.job_type,
            location=j->>'location',industry=j->>'industry',deadline=(j->>'deadline')::date,external_metadata=meta where job_posting_id=jid;
          result:='updated';
        end if;
        delete from public.job_skills where job_posting_id=jid;
        for sk in select value from jsonb_array_elements(c.payload->'skills') loop
          if coalesce(sk->>'evidence','')='' then raise exception 'Skill evidence missing'; end if;
          insert into public.job_skills(job_posting_id,skill_id,is_required) values(jid,(sk->>'skill_id')::bigint,(sk->>'is_required')::boolean);
        end loop;
        insert into public.job_import_sources(provider,external_id,job_posting_id,last_snapshot,last_seen_at)
          values('jsearch',meta->>'external_id',jid,private.import_snapshot(jid),(meta->>'retrieved_at')::timestamptz)
          on conflict(provider,external_id) do update set last_snapshot=excluded.last_snapshot,last_seen_at=excluded.last_seen_at;
      end if;
    end if;
    update public.job_import_candidates set outcome=result,job_posting_id=jid where candidate_id=c.candidate_id;
  end loop;
  update public.job_import_runs set counts=counts||coalesce((select jsonb_object_agg(outcome,n) from
    (select outcome,count(*) n from public.job_import_candidates where run_id=p_run_id and outcome is not null group by outcome) x),'{}') where run_id=p_run_id;
  return (select counts from public.job_import_runs where run_id=p_run_id);
end $$;
create function public.expire_imported_jobs() returns int
language plpgsql security definer set search_path='' as $$
declare n int; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if not (select publication_enabled from private.job_import_settings where singleton) then raise exception 'Publication disabled pending deployment review'; end if;
  update public.job_postings set status='Closed',external_metadata=external_metadata||jsonb_build_object('availability',
    case when (external_metadata->>'expires_at')::timestamptz<=now() then 'expired' else 'stale_needs_review' end)
    where external_metadata is not null and status='Active' and not private.import_available(external_metadata);
  get diagnostics n=row_count; return n;
end $$;
revoke all on function public.start_job_import(jsonb),public.reserve_job_import_request(bigint,int),public.finish_job_import(bigint,text,text,jsonb),
  public.review_job_import(bigint,boolean,text,boolean,jsonb),public.publish_job_import(bigint),public.expire_imported_jobs() from public,anon;
grant execute on function public.start_job_import(jsonb),public.reserve_job_import_request(bigint,int),public.finish_job_import(bigint,text,text,jsonb),
  public.review_job_import(bigint,boolean,text,boolean,jsonb),public.publish_job_import(bigint),public.expire_imported_jobs() to authenticated;

create function public.get_job_sources(p_ids bigint[]) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(job_posting_id,external_metadata),'{}') from public.job_postings where job_posting_id=any(p_ids);
$$;
revoke all on function public.get_job_sources(bigint[]) from public,anon;
grant execute on function public.get_job_sources(bigint[]) to authenticated;

commit;
