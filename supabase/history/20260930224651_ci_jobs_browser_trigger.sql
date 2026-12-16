-- Applied to the live database as migration 20260930224651 (ci_jobs_browser_trigger).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

drop trigger if exists ci_competitor_added on public.ci_competitors;
drop trigger if exists ci_competitor_resumed on public.ci_competitors;
drop function if exists public.ci_notify_fetch();
drop function if exists public.ci_request_fetch(bigint);
drop function if exists public.ci_request_report();
drop function if exists public.ci_post_webhook(jsonb);

create table public.ci_jobs (
 id bigint generated always as identity primary key,
 job text not null check (job in ('track','report')),
 competitor_id bigint references public.ci_competitors on delete cascade,
 token text not null default encode(extensions.gen_random_bytes(18),'hex'),
 created_at timestamptz not null default now(),
 claimed_at timestamptz);
alter table public.ci_jobs enable row level security;

create or replace function public.ci_request_job(p_job text, p_competitor_id bigint default null) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r public.ci_jobs;
begin
  if not public.ci_is_admin() then raise exception 'not allowed'; end if;
  if p_job not in ('track','report') then raise exception 'bad job'; end if;
  if (select count(*) from public.ci_jobs where created_at > now()-interval '1 minute') >= 20 then
    raise exception 'too many requests, wait a minute';
  end if;
  insert into public.ci_jobs(job, competitor_id) values (p_job, p_competitor_id) returning * into r;
  return jsonb_build_object('job_id', r.id, 'token', r.token, 'job', r.job, 'competitor_id', r.competitor_id);
end $$;
revoke all on function public.ci_request_job(text,bigint) from public, anon;
grant execute on function public.ci_request_job(text,bigint) to authenticated;

create or replace function public.ci_claim_job(p_secret text, p_job_id bigint, p_token text) returns jsonb
language plpgsql security definer set search_path=public as $$
declare r public.ci_jobs;
begin
  perform public.ci_check_secret(p_secret);
  update public.ci_jobs set claimed_at=now()
   where id=p_job_id and token=p_token and claimed_at is null and created_at > now()-interval '15 minutes'
  returning * into r;
  if r.id is null then return jsonb_build_object('valid', false); end if;
  delete from public.ci_jobs where created_at < now()-interval '2 days';
  return jsonb_build_object('valid', true, 'job', r.job, 'competitor_id', r.competitor_id);
end $$;
revoke all on function public.ci_claim_job(text,bigint,text) from public;
grant execute on function public.ci_claim_job(text,bigint,text) to anon;
