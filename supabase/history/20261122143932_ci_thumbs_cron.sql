-- Applied to the live database as migration 20261122143932 (ci_thumbs_cron).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create extension if not exists pg_cron;

create or replace function public.ci_thumbs_kick(p_calls int default 4)
returns void language plpgsql security definer set search_path to 'public' as $$
declare s text; i int;
begin
  if not exists (
    select 1 from ci_posts p
    where p.thumb_url is null and coalesce(p.thumbnail_url, p.media_url) is not null
      and (p.thumb_tries < 3 or p.updated_at > coalesce(p.thumb_tried_at, 'epoch')) and p.thumb_tries < 50
  ) then return; end if;                          -- nothing to do: no calls at all
  select value into s from hq_private where key = 'ci_thumb_secret';
  for i in 1..greatest(1, least(p_calls, 6)) loop
    perform net.http_post(
      url := 'https://ltwzmjqrlvqbndmipufm.supabase.co/functions/v1/ci-thumbs',
      body := '{"limit":2}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-ci-secret', s),
      timeout_milliseconds := 60000);
  end loop;
end $$;
revoke all on function public.ci_thumbs_kick(int) from public, anon, authenticated;

select cron.schedule('ci-thumbs-archive', '* * * * *', $$select public.ci_thumbs_kick(4)$$);
