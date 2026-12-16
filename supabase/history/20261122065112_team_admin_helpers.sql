-- Applied to the live database as migration 20261122065112 (team_admin_helpers).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.


alter table public.team_members alter column pin drop not null;

-- moves open work from a removed member; only the server (service role) may call it
create or replace function public.hq_admin_transfer(p_from text, p_to text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_content int := 0; n_tasks int := 0;
begin
  update hq_content set helpers = array_remove(helpers, p_from) where p_from = any(helpers);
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
  delete from profiles where user_id = p_from;
  delete from push_tokens where user_id = p_from;
  return jsonb_build_object('content', n_content, 'tasks', n_tasks);
end $$;
revoke all on function public.hq_admin_transfer(text, text) from public, anon, authenticated;
grant execute on function public.hq_admin_transfer(text, text) to service_role;
