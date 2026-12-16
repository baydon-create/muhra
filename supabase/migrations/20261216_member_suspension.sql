-- Member suspension. A suspended member keeps their row (active = false), so everything they did
-- still shows with their name, but:
--   * hq_is_member / hq_me / hq_is_admin / hq_can_approve / hq_studio_ok are already false for them,
--     so row-level security refuses every read and write, storage included;
--   * every notification path (send-push, hq_ntfy_send, hq_tg_alert, hq_shoot_reminders) already
--     sends only to active members, so Telegram, ntfy and web push all stop;
--   * team-admin bans their login (Supabase Auth ban) and this function ends their open sessions.
-- Reactivating undoes the ban; their Telegram/ntfy links were kept, so notifications resume.

alter table team_members add column if not exists suspended_at timestamptz,
                         add column if not exists suspended_by text;

-- The competitor-intel pages also accept a ci_members row. A suspended HQ member loses that too.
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

-- Signs a user out everywhere: their refresh tokens stop working at once.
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

-- Optional handover when suspending: open content and unfinished tasks go to another member.
-- Like hq_admin_transfer (used by delete) but keeps the profile photo, so old work still shows it.
create or replace function public.hq_admin_handover(p_from text, p_to text)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare n_content int := 0; n_tasks int := 0;
begin
  update hq_content set helpers = array_remove(helpers, p_from) where p_from = any(helpers) and stage not in ('posted','archived');
  if p_to is not null then
    update hq_content set owner = p_to where owner = p_from and stage not in ('posted','archived');
    get diagnostics n_content = row_count;
    update tasks set assigned_to = (
        select coalesce(jsonb_agg(distinct v), '[]'::jsonb)
        from jsonb_array_elements_text(assigned_to) e(x)
        cross join lateral (select to_jsonb(case when e.x = p_from then p_to else e.x end) v) z)
      where jsonb_typeof(assigned_to) = 'array' and assigned_to ? p_from and status <> 'Done';
    get diagnostics n_tasks = row_count;
    update tasks set assigned_to = to_jsonb(p_to) where assigned_to = to_jsonb(p_from) and status <> 'Done';
  end if;
  return jsonb_build_object('content', n_content, 'tasks', n_tasks);
end $function$;
revoke all on function public.hq_admin_handover(text, text) from public, anon, authenticated;
grant execute on function public.hq_admin_handover(text, text) to service_role;
