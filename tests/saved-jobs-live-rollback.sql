-- Run after saved-jobs-live.cjs prepare/setup and verify, before cleanup.
-- Uses only synthetic identities. All job/save/application changes roll back.
begin;
select set_config('request.jwt.claims',jsonb_build_object('sub',u.id,'session_id',s.id)::text,true)
from auth.users u join auth.sessions s on s.user_id=u.id
where u.raw_app_meta_data->>'saved_jobs_test'='true' limit 1;
do $$
declare jid bigint;
begin
  if auth.uid() is null then raise exception 'Synthetic active session required'; end if;
  select least(coalesce(min(job_posting_id),0),0)-2 into jid from public.job_postings;
  perform set_config('test.saved_job_one',jid::text,true);
  perform set_config('test.saved_job_two',(jid+1)::text,true);
  insert into public.job_postings(job_posting_id,title,company,description,location,job_type)
  overriding system value
  values(jid,'Synthetic saved closure test','Synthetic','Rollback only','Remote','Internship'),
    (jid+1,'Synthetic saved expiry test','Synthetic','Rollback only','Remote','Internship');
end $$;
set local role authenticated;
insert into public.saved_jobs(user_id,job_posting_id) values
  (auth.uid(),current_setting('test.saved_job_one')::bigint),
  (auth.uid(),current_setting('test.saved_job_two')::bigint);
reset role;
update public.job_postings set status='Closed' where job_posting_id=current_setting('test.saved_job_one')::bigint;
update public.job_postings set deadline='2000-01-01' where job_posting_id=current_setting('test.saved_job_two')::bigint;
set local role authenticated;
do $$
declare jid bigint; n integer;
begin
  foreach jid in array array[current_setting('test.saved_job_one')::bigint,current_setting('test.saved_job_two')::bigint] loop
    select count(*) into n from public.saved_jobs s join public.job_postings j using(job_posting_id) where s.job_posting_id=jid;
    if n<>1 then raise exception 'Saved unavailable job not visible'; end if;
    if public.get_skill_analysis_for_job(auth.uid(),jid) is not null then raise exception 'Unavailable analysis allowed'; end if;
    begin
      insert into public.applications(user_id,job_posting_id,status) values(auth.uid(),jid,'Submitted');
      raise exception 'Unavailable application allowed';
    exception when insufficient_privilege then null;
    end;
    delete from public.saved_jobs where user_id=auth.uid() and job_posting_id=jid;
    get diagnostics n = row_count;
    if n<>1 then raise exception 'Unsave unavailable job failed'; end if;
  end loop;
end $$;
rollback;
select 'PASS: saved closed/expired jobs remain visible; analysis/applications blocked; unsave works; fixtures rolled back' as result;
