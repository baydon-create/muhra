-- Applied to the live database as migration 20261216013141 (member_suspension_handover).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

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
