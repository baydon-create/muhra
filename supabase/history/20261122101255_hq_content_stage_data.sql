-- Applied to the live database as migration 20261122101255 (hq_content_stage_data).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.hq_content add column if not exists stage_data jsonb not null default '{}'::jsonb;

-- Per-stage workspace: notes (text), links[], files[]. Append/remove are atomic, nothing is overwritten.
create or replace function public.hq_stage_patch(p_item uuid, p_stage text, p_op text, p_kind text, p_entry jsonb default null, p_id text default null, p_text text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare me text := hq_me(); cur jsonb; arr jsonb; e jsonb;
begin
  if me is null then raise exception 'not_a_member'; end if;
  if p_stage not in ('idea','script','shoot','edit','review','approved','scheduled','posted') then raise exception 'bad_stage'; end if;
  select coalesce(stage_data,'{}'::jsonb) into cur from hq_content where id = p_item for update;
  if not found then raise exception 'not_found'; end if;
  if p_op = 'note' then
    cur := jsonb_set(cur, array[p_stage], coalesce(cur->p_stage,'{}'::jsonb) || jsonb_build_object('notes', left(coalesce(p_text,''), 8000), 'notes_by', me, 'notes_at', now()), true);
  elsif p_op = 'add' and p_kind in ('links','files') then
    e := coalesce(p_entry,'{}'::jsonb) || jsonb_build_object('id', encode(extensions.gen_random_bytes(6),'hex'), 'by', me, 'at', now());
    arr := coalesce(cur->p_stage->p_kind, '[]'::jsonb) || jsonb_build_array(e);
    cur := jsonb_set(cur, array[p_stage], coalesce(cur->p_stage,'{}'::jsonb) || jsonb_build_object(p_kind, arr), true);
  elsif p_op = 'remove' and p_kind in ('links','files') then
    select coalesce(jsonb_agg(x), '[]'::jsonb) into arr from jsonb_array_elements(coalesce(cur->p_stage->p_kind,'[]'::jsonb)) x
      where x->>'id' is distinct from p_id or ((x->>'by') <> me and not hq_is_admin());
    cur := jsonb_set(cur, array[p_stage, p_kind], arr, true);
  else raise exception 'bad_op'; end if;
  update hq_content set stage_data = cur, updated_at = now() where id = p_item;
  return cur;
end $$;
revoke all on function public.hq_stage_patch(uuid,text,text,text,jsonb,text,text) from public, anon;
grant execute on function public.hq_stage_patch(uuid,text,text,text,jsonb,text,text) to authenticated;
