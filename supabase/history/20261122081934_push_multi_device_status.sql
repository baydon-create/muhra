-- Applied to the live database as migration 20261122081934 (push_multi_device_status).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.push_tokens drop constraint push_tokens_pkey;
alter table public.push_tokens add column if not exists device text;
alter table public.push_tokens add primary key (user_id, token);
create or replace function public.hq_push_status()
returns table(member_id text, devices int, last_seen timestamptz)
language sql stable security definer set search_path = public as $$
  select m.id, count(p.token)::int, max(p.updated_at)
  from team_members m left join push_tokens p on p.user_id = m.id
  where hq_is_member() and m.active
  group by m.id;
$$;
revoke all on function public.hq_push_status() from public, anon;
grant execute on function public.hq_push_status() to authenticated;
