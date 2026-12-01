-- Harden review and report both gates. Does not publish or enable publication.
alter table public.job_import_candidates add column eligibility_resolved boolean not null default false;
drop function public.review_job_import(bigint,boolean,text,boolean,jsonb);
create function public.review_job_import(p_candidate_id bigint,p_approve boolean,p_note text,p_rights_confirmed boolean,p_job jsonb default null,p_eligibility_resolved boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare c public.job_import_candidates; j jsonb; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  select * into c from public.job_import_candidates where candidate_id=p_candidate_id for update;
  if not found or c.outcome is not null then raise exception 'Candidate unavailable'; end if;
  if not exists(select 1 from public.job_import_runs where run_id=c.run_id and status in ('completed','bounded')) then raise exception 'Incomplete imports cannot be approved'; end if;
  if p_approve and (coalesce(c.payload->>'decision','') not in ('eligible','review') or p_rights_confirmed is not true or length(btrim(coalesce(p_note,'')))<10 or (c.payload->>'decision'='review' and p_eligibility_resolved is not true)) then raise exception 'Resolve eligibility and confirm source rights with a review note'; end if;
  j:=coalesce(p_job,c.payload->'job');
  if p_approve and (coalesce(j->>'title','')='' or length(j->>'title')>150 or coalesce(j->>'company','')='' or length(j->>'company')>150 or
    coalesce(j->>'description','')='' or coalesce(j->>'location','')='' or length(j->>'location')>100 or coalesce(j->>'job_type','') not in ('Internship','Full-Time','Part-Time')) then raise exception 'Publication fields incomplete'; end if;
  update public.job_import_candidates set payload=jsonb_set(payload,'{job}',j),review_status=case when p_approve then 'approved' else 'rejected' end,
    eligibility_resolved=p_eligibility_resolved is true,rights_confirmed=p_rights_confirmed is true,review_note=p_note,reviewed_by=auth.uid(),reviewed_at=now() where candidate_id=p_candidate_id;
end $$;


revoke all on function public.review_job_import(bigint,boolean,text,boolean,jsonb,boolean) from public,anon;
grant execute on function public.review_job_import(bigint,boolean,text,boolean,jsonb,boolean) to authenticated;
create or replace function public.publish_job_import(p_run_id bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.job_import_candidates; src public.job_import_sources; j jsonb; meta jsonb; sk jsonb; jid bigint; result text; is_closure boolean; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if (select publication_enabled from private.job_import_settings where singleton) is not true then raise exception 'Publication disabled pending deployment review'; end if;
  -- Serializes import writers, including cross-process requests and duplicate previews.
  perform pg_advisory_xact_lock(972631);
  perform 1 from public.job_import_runs where run_id=p_run_id and status in ('completed','bounded') for update;
  if not found then raise exception 'Only complete previews can publish'; end if;
  for c in select * from public.job_import_candidates where run_id=p_run_id and outcome is null order by candidate_id for update loop
    j:=c.payload->'job'; meta:=c.payload->'source'; jid:=null; result:=null;
    is_closure:=coalesce(c.payload->'reasons','[]') ?| array['expired','withdrawn'];
    if not is_closure and (c.review_status<>'approved' or not c.rights_confirmed or c.reviewed_by is null or length(btrim(coalesce(c.review_note,'')))<10 or coalesce(c.payload->>'decision','') not in ('eligible','review') or (c.payload->>'decision'='review' and not c.eligibility_resolved)) then continue; end if;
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
      if nullif(meta->>'retrieved_at','') is null or (meta->>'retrieved_at')::timestamptz>now()+interval '5 minutes' or not private.import_available(meta) or (meta->>'retrieved_at')::timestamptz<now()-interval '24 hours' or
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
create or replace function public.expire_imported_jobs() returns int
language plpgsql security definer set search_path='' as $$
declare n int; begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  if (select publication_enabled from private.job_import_settings where singleton) is not true then raise exception 'Publication disabled pending deployment review'; end if;
  update public.job_postings set status='Closed',external_metadata=external_metadata||jsonb_build_object('availability',
    case when (external_metadata->>'expires_at')::timestamptz<=now() then 'expired' else 'stale_needs_review' end)
    where external_metadata is not null and status='Active' and not private.import_available(external_metadata);
  get diagnostics n=row_count; return n;
end $$;

create function public.job_import_publication_enabled() returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Not authorized' using errcode='42501'; end if;
  return coalesce((select publication_enabled from private.job_import_settings where singleton),false);
end $$;
revoke all on function public.job_import_publication_enabled() from public,anon;
grant execute on function public.job_import_publication_enabled() to authenticated;
