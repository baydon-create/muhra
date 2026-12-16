-- Applied to the live database as migration 20261205181310 (ntfy_confirm).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table hq_ntfy add column if not exists confirmed_at timestamptz;

create or replace function hq_ntfy_status()
returns table(member_id text, linked boolean, linked_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select m.id, n.confirmed_at is not null, n.confirmed_at
  from team_members m left join hq_ntfy n on n.member_id = m.id
  where hq_is_member() and m.active;
$$;

create or replace function hq_ntfy_confirm()
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if hq_me() is null then raise exception 'not_a_member'; end if;
  update hq_ntfy set confirmed_at = now() where member_id = hq_me();
end $$;
revoke all on function hq_ntfy_confirm() from public, anon;
grant execute on function hq_ntfy_confirm() to authenticated;
