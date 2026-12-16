-- Applied to the live database as migration 20261216012912 (member_suspension).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table team_members add column if not exists suspended_at timestamptz,
                         add column if not exists suspended_by text;

create or replace function public.ci_is_member()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select (exists(select 1 from public.ci_members where user_id = auth.uid()) or public.hq_is_member())
     and not exists(select 1 from public.team_members where user_id = auth.uid() and not active)
$$;
create or replace function public.ci_is_admin()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select (exists(select 1 from public.ci_members where user_id = auth.uid() and role = 'admin') or public.hq_is_admin())
     and not exists(select 1 from public.team_members where user_id = auth.uid() and not active)
$$;

create or replace function public.hq_admin_end_sessions(p_user uuid)
returns integer language plpgsql security definer set search_path to 'public', 'auth' as $$
declare n int;
begin
  delete from auth.sessions where user_id = p_user;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.hq_admin_end_sessions(uuid) from public, anon, authenticated;
grant execute on function public.hq_admin_end_sessions(uuid) to service_role;
