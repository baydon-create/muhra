-- Content pipeline, round 3: one pipeline, five locked steps.
--   1 الفكرة (idea)  →  2 السكريبت (script)  →  3 التصوير (shoot)  →  4 المونتاج والاعتماد (edit, review)  →  5 النشر (approved, scheduled, posted)
-- A step is finished completely before the next one starts. Closing a step stamps hq_content.gates->step,
-- and from then on its fields are read-only. The only way to change them is a logged revision
-- (hq_content_revise) that changes what is already there: a revision never fills a blank or adds an entry.
--
-- This file is additive and safe while the old screens are still live: new columns, private cards,
-- and the functions the new pipeline screen calls. The guard that enforces the locks on direct updates,
-- and the move of Shoots and Maha Studio into the pipeline, are in 20261204_pipeline_merge.sql.

-- ───────── new fields, one set per step ─────────
alter table public.hq_content add column if not exists hook text;                          -- 1 idea: the first 2 seconds
alter table public.hq_content add column if not exists goal text;                          -- 1 idea: what the piece is for
alter table public.hq_content add column if not exists onscreen text;                      -- 2 script: on-screen text
alter table public.hq_content add column if not exists caption_draft text;                 -- 2 script: first caption
alter table public.hq_content add column if not exists shots jsonb not null default '[]';  -- 2 script: shot list [{id,title,framing,corner,note,done,no_face,by,at}]
alter table public.hq_content add column if not exists call_sheet jsonb not null default '{}'; -- 3 shoot: {date,time,location,location_url,talent,outfits,props,notes}
alter table public.hq_content add column if not exists edit_link text;                     -- 4 edit: the final cut
alter table public.hq_content add column if not exists cover_url text;                     -- 4 edit: reel cover
alter table public.hq_content add column if not exists face_ok boolean not null default false; -- 4 edit: faceless cards, final cut checked frame by frame
alter table public.hq_content add column if not exists publish jsonb not null default '{}';    -- 5 publish: {instagram:{date,url,by,at}, tiktok:{…}}
alter table public.hq_content add column if not exists gates jsonb not null default '{}';      -- {idea:{at,by}, script:{…}, shoot:{…}, edit:{…}, publish:{…}}
alter table public.hq_content add column if not exists private boolean not null default false; -- Maha Studio cards: only studio members see them
alter table public.hq_content add column if not exists faceless boolean not null default false; -- no face in any frame (Maha Studio rule)
alter table public.hq_content add column if not exists origin text;                        -- where a moved card came from, e.g. studio_post:<id>
create index if not exists hq_content_origin_idx on public.hq_content(origin) where origin is not null;
create index if not exists hq_content_private_idx on public.hq_content(private) where private;

-- ───────── private cards (Maha Studio) ─────────
drop policy if exists hq_content_rw on public.hq_content;
drop policy if exists hq_content_ins on public.hq_content;
drop policy if exists hq_content_upd on public.hq_content;
create policy hq_content_rw on public.hq_content for select to authenticated using (hq_is_member() and (not private or hq_studio_ok()));
create policy hq_content_ins on public.hq_content for insert to authenticated with check (hq_is_member() and (not private or hq_studio_ok()));
create policy hq_content_upd on public.hq_content for update to authenticated using (hq_is_member() and (not private or hq_studio_ok())) with check (hq_is_member() and (not private or hq_studio_ok()));

-- ───────── which step a stage belongs to, which fields a step owns ─────────
create or replace function public.hq_step_of(p_stage text)
returns text language sql immutable as $$
  select case when p_stage in ('edit','review') then 'edit'
              when p_stage in ('approved','scheduled','posted') then 'publish'
              else p_stage end
$$;

create or replace function public.hq_step_fields(p_step text)
returns text[] language sql immutable as $$
  select case p_step
    when 'idea'    then array['title','type','platforms','pillar','product','product_ids','hook','goal','brief','ref_url','publish_date','faceless','private']
    when 'script'  then array['script','onscreen','caption_draft','shots']
    when 'shoot'   then array['call_sheet','drive_link','footage_source','footage_note']
    when 'edit'    then array['edit_link','cover_url','caption','face_ok']
    when 'publish' then array['publish','post_url']
    else '{}'::text[] end
$$;

-- Pillars that are about a product: the product must be fixed at the idea step.
create or replace function public.hq_product_pillar(p text)
returns boolean language sql immutable as $$
  select coalesce(p in ('إطلاق منتج','تنسيقات','عروض','آراء عملاء / UGC'), false)
$$;

-- What is still missing before a step can be closed. The pipeline screen shows the same list (hub/pipeline.js REQ).
create or replace function public.hq_step_missing(c public.hq_content, p_step text)
returns text[] language plpgsql stable set search_path = public as $$
declare m text[] := '{}'; blank constant text := '^\s*$'; p text;
begin
  if p_step = 'idea' then
    if coalesce(c.title, '') ~ blank then m := array_append(m, 'title'); end if;
    if c.owner is null then m := array_append(m, 'owner'); end if;
    if coalesce(c.hook, '') ~ blank then m := array_append(m, 'hook'); end if;
    if coalesce(c.goal, '') ~ blank then m := array_append(m, 'goal'); end if;
    if coalesce(c.pillar, '') ~ blank then m := array_append(m, 'pillar'); end if;
    if coalesce(array_length(c.platforms, 1), 0) = 0 then m := array_append(m, 'platforms'); end if;
    if c.publish_date is null then m := array_append(m, 'publish_date'); end if;
    if hq_product_pillar(c.pillar) and coalesce(array_length(c.product_ids, 1), 0) = 0 and coalesce(c.product, '') ~ blank then m := array_append(m, 'product'); end if;
  elsif p_step = 'script' then
    if coalesce(c.script, '') ~ blank and jsonb_array_length(coalesce(c.shots, '[]')) = 0 then m := array_append(m, 'script'); end if;
    if c.type <> 'story' and coalesce(c.caption_draft, '') ~ blank then m := array_append(m, 'caption_draft'); end if;
  elsif p_step = 'shoot' then
    if c.footage_source = 'existing' then
      if coalesce(c.footage_note, '') ~ blank then m := array_append(m, 'footage_note'); end if;
    else
      if coalesce(c.call_sheet->>'date', '') ~ blank then m := array_append(m, 'cs_date'); end if;
      if coalesce(c.call_sheet->>'location', '') ~ blank then m := array_append(m, 'cs_location'); end if;
      if coalesce(c.call_sheet->>'talent', '') ~ blank then m := array_append(m, 'cs_talent'); end if;
      if coalesce(c.call_sheet->>'outfits', '') ~ blank then m := array_append(m, 'cs_outfits'); end if;
      if exists (select 1 from jsonb_array_elements(coalesce(c.shots, '[]')) x where not coalesce((x->>'done')::boolean, false)) then m := array_append(m, 'shots_done'); end if;
    end if;
    if coalesce(c.drive_link, '') !~ '^https?://' then m := array_append(m, 'drive_link'); end if;
    if c.faceless and exists (select 1 from jsonb_array_elements(coalesce(c.shots, '[]')) x where not coalesce((x->>'no_face')::boolean, false)) then m := array_append(m, 'no_face'); end if;
  elsif p_step = 'edit' then
    if coalesce(c.edit_link, '') !~ '^https?://' then m := array_append(m, 'edit_link'); end if;
    if c.type <> 'story' and coalesce(c.caption, '') ~ blank then m := array_append(m, 'caption'); end if;
    if c.type in ('reel','tiktok') and coalesce(c.cover_url, '') !~ '^https?://' then m := array_append(m, 'cover_url'); end if;
    if c.faceless and not c.face_ok then m := array_append(m, 'face_ok'); end if;
  elsif p_step = 'publish' then
    foreach p in array coalesce(c.platforms, '{}'::text[]) loop
      if coalesce(c.publish->p->>'url', '') !~ '^https?://' then m := array_append(m, 'pub_' || p); end if;
    end loop;
  end if;
  return m;
end $$;

-- ───────── closing a step ─────────
-- idea / script / shoot: checks the step is complete, stamps the gate, moves the card to the next step.
-- edit: checks the cut is complete and sends it to review (the gate closes on approval, hq_step_approve).
create or replace function public.hq_step_complete(p_item uuid, p_step text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); c hq_content; miss text[]; nxt text; g jsonb;
begin
  if me is null then raise exception 'not_a_member'; end if;
  select * into c from hq_content where id = p_item for update;
  if not found or (c.private and not hq_studio_ok()) then raise exception 'not_found'; end if;
  if c.stage = 'archived' then raise exception 'archived'; end if;
  if hq_step_of(c.stage) <> p_step then raise exception 'not_current_step'; end if;
  if p_step not in ('idea','script','shoot','edit') then raise exception 'bad_step'; end if;
  if p_step = 'edit' and c.stage <> 'edit' then raise exception 'already_in_review'; end if;
  miss := hq_step_missing(c, p_step);
  if coalesce(array_length(miss, 1), 0) > 0 then raise exception 'missing:%', array_to_string(miss, ',') using errcode = '23514'; end if;
  perform set_config('hq.step', '1', true);
  if p_step = 'edit' then
    update hq_content set stage = 'review', changes_note = null where id = p_item;
    insert into hq_activity (item_id, actor, action, from_stage, to_stage) values (p_item, me, 'stage', 'edit', 'review');
    return jsonb_build_object('stage', 'review');
  end if;
  nxt := case p_step when 'idea' then 'script' when 'script' then 'shoot' else 'edit' end;
  g := coalesce(c.gates, '{}') || jsonb_build_object(p_step, jsonb_build_object('at', now(), 'by', me));
  update hq_content set stage = nxt, gates = g, changes_note = null,
    caption = case when p_step = 'script' and coalesce(caption, '') ~ '^\s*$' then caption_draft else caption end
  where id = p_item;
  insert into hq_activity (item_id, actor, action, from_stage, to_stage, note) values (p_item, me, 'gate', c.stage, nxt, p_step);
  return jsonb_build_object('stage', nxt, 'gates', g);
end $$;

-- Approval closes step 4: the edit is locked and the card is ready to publish.
create or replace function public.hq_step_approve(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); c hq_content; miss text[]; g jsonb;
begin
  if me is null then raise exception 'not_a_member'; end if;
  if not hq_can_approve() then raise exception 'only_approvers_can_approve' using errcode = '42501'; end if;
  select * into c from hq_content where id = p_item for update;
  if not found or (c.private and not hq_studio_ok()) then raise exception 'not_found'; end if;
  if c.stage not in ('edit','review') then raise exception 'not_current_step'; end if;
  miss := hq_step_missing(c, 'edit');
  if coalesce(array_length(miss, 1), 0) > 0 then raise exception 'missing:%', array_to_string(miss, ',') using errcode = '23514'; end if;
  perform set_config('hq.step', '1', true);
  g := coalesce(c.gates, '{}') || jsonb_build_object('edit', jsonb_build_object('at', now(), 'by', me));
  update hq_content set stage = 'approved', gates = g, approved_by = me, approved_at = now(), changes_note = null where id = p_item;
  insert into hq_activity (item_id, actor, action, from_stage, to_stage, note) values (p_item, me, 'gate', c.stage, 'approved', 'edit');
  return jsonb_build_object('stage', 'approved', 'gates', g);
end $$;

-- Feedback on the edit stays on the edit: the card goes back to «edit» with the note. Earlier steps stay locked.
create or replace function public.hq_step_changes(p_item uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); c hq_content; v text := nullif(left(btrim(coalesce(p_note, '')), 2000), '');
begin
  if me is null then raise exception 'not_a_member'; end if;
  if not hq_can_approve() then raise exception 'only_approvers_can_approve' using errcode = '42501'; end if;
  if v is null then raise exception 'note_required'; end if;
  select * into c from hq_content where id = p_item for update;
  if not found or (c.private and not hq_studio_ok()) then raise exception 'not_found'; end if;
  if c.stage <> 'review' then raise exception 'not_in_review'; end if;
  perform set_config('hq.step', '1', true);
  update hq_content set stage = 'edit', changes_note = v where id = p_item;
  insert into hq_activity (item_id, actor, action, from_stage, to_stage, note) values (p_item, me, 'changes', 'review', 'edit', v);
  insert into hq_comments (item_id, author, text) values (p_item, me, 'تعديلات على المونتاج: ' || v);
  return jsonb_build_object('stage', 'edit');
end $$;

-- Step 5, one platform at a time: the date it goes out and, once live, its link.
-- Every platform has a live link → posted, and the publish step closes.
create or replace function public.hq_publish_platform(p_item uuid, p_platform text, p_date date, p_url text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); c hq_content; pub jsonb; v_url text := nullif(btrim(coalesce(p_url, '')), ''); done boolean; p text; first_url text; nstage text;
begin
  if me is null then raise exception 'not_a_member'; end if;
  select * into c from hq_content where id = p_item for update;
  if not found or (c.private and not hq_studio_ok()) then raise exception 'not_found'; end if;
  if c.stage not in ('approved','scheduled') then raise exception 'not_current_step'; end if;
  if c.gates ? 'publish' then raise exception 'step_locked'; end if;
  if not (p_platform = any(coalesce(c.platforms, '{}'::text[]))) then raise exception 'bad_platform'; end if;
  if v_url is not null and v_url !~ '^https?://' then raise exception 'bad_url'; end if;
  pub := coalesce(c.publish, '{}') || jsonb_build_object(p_platform, jsonb_strip_nulls(jsonb_build_object('date', p_date, 'url', v_url, 'by', me, 'at', now())));
  done := true;
  foreach p in array coalesce(c.platforms, '{}'::text[]) loop
    if coalesce(pub->p->>'url', '') = '' then done := false; else first_url := coalesce(first_url, pub->p->>'url'); end if;
  end loop;
  nstage := case when done then 'posted' else 'scheduled' end;
  perform set_config('hq.step', '1', true);
  update hq_content set publish = pub, stage = nstage,
    publish_date = coalesce(p_date, publish_date),
    post_url = case when done then coalesce(post_url, first_url) else post_url end,
    gates = case when done then coalesce(gates, '{}') || jsonb_build_object('publish', jsonb_build_object('at', now(), 'by', me)) else gates end
  where id = p_item;
  if nstage <> c.stage then insert into hq_activity (item_id, actor, action, from_stage, to_stage, note) values (p_item, me, case when done then 'gate' else 'stage' end, c.stage, nstage, case when done then 'publish' end); end if;
  return jsonb_build_object('stage', nstage, 'publish', pub);
end $$;

-- ───────── revising a closed step ─────────
-- Changes fields of closed steps only, only fields that already have a value, never more entries than before.
-- Every revision is logged with its reason.
create or replace function public.hq_content_revise(p_item uuid, p_patch jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); c hq_content; r hq_content; k text; step text; oldv jsonb; newv jsonb; v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 1000), '');
  allowed text[] := '{}'; s text; changed text[] := '{}';
begin
  if me is null then raise exception 'not_a_member'; end if;
  if v_reason is null then raise exception 'reason_required'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'bad_patch'; end if;
  select * into c from hq_content where id = p_item for update;
  if not found or (c.private and not hq_studio_ok()) then raise exception 'not_found'; end if;
  foreach s in array array['idea','script','shoot','edit','publish'] loop
    if c.gates ? s then allowed := allowed || hq_step_fields(s); end if;
  end loop;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any(allowed)) then raise exception 'not_locked:%', k; end if;
    if k = 'private' and not hq_studio_ok() then raise exception 'studio_only'; end if;
    oldv := to_jsonb(c)->k; newv := p_patch->k;
    if newv is not distinct from oldv then continue; end if;
    -- a revision changes what is there: no filling blanks, no extra entries
    if oldv is null or oldv = 'null'::jsonb or oldv = '""'::jsonb or oldv = '[]'::jsonb or oldv = '{}'::jsonb then raise exception 'revise_blank:%', k; end if;
    if jsonb_typeof(oldv) = 'array' then
      if jsonb_typeof(newv) <> 'array' or jsonb_array_length(newv) > jsonb_array_length(oldv) then raise exception 'revise_adds:%', k; end if;
      if k = 'shots' and exists (select 1 from jsonb_array_elements(newv) x where not exists (select 1 from jsonb_array_elements(oldv) y where y->>'id' = x->>'id')) then raise exception 'revise_adds:%', k; end if;
    elsif jsonb_typeof(oldv) = 'object' then
      if jsonb_typeof(newv) <> 'object' then raise exception 'bad_patch'; end if;
      if exists (select 1 from jsonb_each(newv) e where coalesce(oldv->>e.key, '') = '' and coalesce(e.value #>> '{}', '') <> '' and jsonb_typeof(e.value) <> 'object') then raise exception 'revise_adds:%', k; end if;
      if exists (select 1 from jsonb_each(newv) e where jsonb_typeof(e.value) = 'object' and not (oldv ? e.key)) then raise exception 'revise_adds:%', k; end if;
    elsif newv is null or newv = 'null'::jsonb or newv = '""'::jsonb then
      if k in ('title','hook','goal','pillar','script','caption','edit_link','drive_link') then raise exception 'revise_empties:%', k; end if;
    end if;
    changed := changed || k;
  end loop;
  if coalesce(array_length(changed, 1), 0) = 0 then return jsonb_build_object('changed', '[]'::jsonb); end if;
  r := jsonb_populate_record(c, p_patch);
  perform set_config('hq.revise', '1', true);
  update hq_content set title = r.title, type = r.type, platforms = r.platforms, pillar = r.pillar, product = r.product, product_ids = r.product_ids,
    hook = r.hook, goal = r.goal, brief = r.brief, ref_url = r.ref_url, publish_date = r.publish_date, faceless = r.faceless, private = r.private,
    script = r.script, onscreen = r.onscreen, caption_draft = r.caption_draft, shots = r.shots,
    call_sheet = r.call_sheet, drive_link = r.drive_link, footage_source = r.footage_source, footage_note = r.footage_note,
    edit_link = r.edit_link, cover_url = r.cover_url, caption = r.caption, face_ok = r.face_ok,
    publish = r.publish, post_url = r.post_url
  where id = p_item;
  insert into hq_activity (item_id, actor, action, note) values (p_item, me, 'revise', array_to_string(changed, ',') || ' — ' || v_reason);
  return jsonb_build_object('changed', to_jsonb(changed));
end $$;

-- ───────── the shot list on a card ─────────
-- Edited one entry at a time. Once the script is closed the list is fixed: on shoot day only «done» and «no face»
-- can be ticked, and once the shoot is closed nothing changes (use a revision).
create or replace function public.hq_shot_patch(p_item uuid, p_op text, p_entry jsonb default null, p_id text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare me text := hq_me(); c hq_content; cur jsonb; e jsonb; out_arr jsonb; extra text[];
begin
  if me is null then raise exception 'not_a_member'; end if;
  select * into c from hq_content where id = p_item for update;
  if not found or (c.private and not hq_studio_ok()) then raise exception 'not_found'; end if;
  if c.gates ? 'shoot' then raise exception 'step_locked'; end if;
  if c.gates ? 'script' then
    if p_op <> 'update' then raise exception 'step_locked'; end if;
    select array_agg(k) into extra from jsonb_object_keys(coalesce(p_entry, '{}')) k where k not in ('done','no_face');
    if extra is not null then raise exception 'step_locked'; end if;
  elsif coalesce(p_entry, '{}') ?| array['done','no_face'] then
    raise exception 'not_shoot_day';
  end if;
  cur := coalesce(c.shots, '[]');
  if p_op = 'add' then
    e := (coalesce(p_entry, '{}') - 'id' - 'by' - 'at' - 'done' - 'no_face') || jsonb_build_object('id', encode(extensions.gen_random_bytes(6), 'hex'), 'by', me, 'at', now(), 'done', false, 'no_face', false);
    out_arr := cur || jsonb_build_array(e);
  elsif p_op = 'update' then
    select coalesce(jsonb_agg(case when x->>'id' = p_id then x || (coalesce(p_entry, '{}') - 'id' - 'by' - 'at') else x end order by o), '[]')
      into out_arr from jsonb_array_elements(cur) with ordinality t(x, o);
  elsif p_op = 'remove' then
    select coalesce(jsonb_agg(x order by o), '[]') into out_arr from jsonb_array_elements(cur) with ordinality t(x, o) where x->>'id' is distinct from p_id;
  elsif p_op = 'move' then
    with a as (select x, o from jsonb_array_elements(cur) with ordinality t(x, o)),
         me_row as (select o from a where x->>'id' = p_id),
         swap as (select a.o from a, me_row where a.o = me_row.o + coalesce((p_entry->>'dir')::int, 0))
    select coalesce(jsonb_agg(x order by case when o = (select o from me_row) then (select o from swap) when o = (select o from swap) then (select o from me_row) else o end), '[]')
      into out_arr from a;
  else raise exception 'bad_op'; end if;
  perform set_config('hq.step', '1', true);
  update hq_content set shots = out_arr where id = p_item;
  return out_arr;
end $$;

-- ───────── step notes, links and files ─────────
-- Same as before, keyed by step (idea, script, shoot, edit, publish; older cards also have review/approved/… keys).
-- A closed step takes nothing new; only an admin can remove an entry from it.
create or replace function public.hq_stage_patch(p_item uuid, p_stage text, p_op text, p_kind text, p_entry jsonb default null, p_id text default null, p_text text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare me text := hq_me(); cur jsonb; arr jsonb; e jsonb; g jsonb; prv boolean;
begin
  if me is null then raise exception 'not_a_member'; end if;
  if p_stage not in ('idea','script','shoot','edit','review','approved','scheduled','posted','publish') then raise exception 'bad_stage'; end if;
  select coalesce(stage_data,'{}'::jsonb), coalesce(gates, '{}'), private into cur, g, prv from hq_content where id = p_item for update;
  if not found or (prv and not hq_studio_ok()) then raise exception 'not_found'; end if;
  if g ? hq_step_of(p_stage) and not (p_op = 'remove' and hq_is_admin()) then raise exception 'step_locked'; end if;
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

revoke execute on function public.hq_step_complete(uuid, text), public.hq_step_approve(uuid), public.hq_step_changes(uuid, text),
  public.hq_publish_platform(uuid, text, date, text), public.hq_content_revise(uuid, jsonb, text), public.hq_shot_patch(uuid, text, jsonb, text),
  public.hq_stage_patch(uuid, text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.hq_step_complete(uuid, text), public.hq_step_approve(uuid), public.hq_step_changes(uuid, text),
  public.hq_publish_platform(uuid, text, date, text), public.hq_content_revise(uuid, jsonb, text), public.hq_shot_patch(uuid, text, jsonb, text),
  public.hq_stage_patch(uuid, text, text, text, jsonb, text, text) to authenticated;
