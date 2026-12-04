-- Content pipeline, round 3, part 2: enforce the locks and move Shoots and Maha Studio into the pipeline.
-- Apply together with the new hub screens (hub/pipeline.js): the old screens move cards by updating hq_content.stage
-- directly, which this guard refuses.
--
-- Nothing is deleted. hq_shoots, hq_shoot_budget, hq_studio_posts and hq_studio_ideas stay as they are, and every moved
-- entry is marked (hq_content.origin, hq_studio_posts.content_id, hq_studio_ideas.status/post_id) so this file can run
-- twice without making duplicates.

-- ───────── the guard ─────────
-- Team members (signed in) can't change the stage or the gates directly: only through the step functions.
-- Fields of a closed step can only change through hq_content_revise. Automations (n8n publishing queue,
-- service role: no signed-in member) are not limited.
create or replace function public.hq_content_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare me text := hq_me(); s text; f text; locked text[] := '{}';
begin
  if me is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.private and not hq_studio_ok() then raise exception 'studio_only' using errcode = '42501'; end if;
    if current_setting('hq.step', true) is distinct from '1' then
      new.stage := 'idea'; new.gates := '{}'; new.publish := '{}'; new.approved_by := null; new.approved_at := null;
    end if;
    return new;
  end if;
  if new.private is distinct from old.private and not hq_studio_ok() then raise exception 'studio_only' using errcode = '42501'; end if;
  if current_setting('hq.revise', true) = '1' or current_setting('hq.step', true) = '1' then return new; end if;
  if new.stage is distinct from old.stage and not (new.stage = 'archived' or old.stage = 'archived') then
    raise exception 'use_steps' using errcode = '42501';
  end if;
  if new.gates is distinct from old.gates or new.publish is distinct from old.publish
     or new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by then
    raise exception 'use_steps' using errcode = '42501';
  end if;
  if new.shots is distinct from old.shots then raise exception 'use_steps' using errcode = '42501'; end if;
  foreach s in array array['idea','script','shoot','edit','publish'] loop
    if old.gates ? s then locked := locked || hq_step_fields(s); end if;
  end loop;
  foreach f in array locked loop
    if (to_jsonb(new)->f) is distinct from (to_jsonb(old)->f) then
      raise exception 'step_locked:%', f using errcode = '42501';
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists hq_content_guard on public.hq_content;
create trigger hq_content_guard before insert or update on public.hq_content for each row execute function public.hq_content_guard();

-- ───────── move Maha Studio posts in ─────────
-- The old Studio guard only lets signed-in studio members update posts; the migration runs as no one, so it is paused for the move.
alter table public.hq_studio_posts disable trigger hq_studio_posts_guard;
do $$
declare p record; cid uuid; stg text; pil text; g jsonb; steps text[] := array['idea','script','shoot','edit','publish']; i int;
begin
  perform set_config('hq.step', '1', true);
  for p in select * from hq_studio_posts where stage <> 'archived' and content_id is null order by post_date nulls last loop
    if exists (select 1 from hq_content where origin = 'studio_post:' || p.id) then continue; end if;
    stg := case p.stage when 'planned' then 'idea' when 'shooting' then 'shoot' when 'editing' then 'edit' when 'review' then 'review' when 'ready' then 'approved' else 'posted' end;
    pil := case p.pillar when 'styling' then 'تنسيقات' when 'story' then 'براند' else 'كواليس' end;
    -- steps before the current one count as closed
    g := '{}';
    for i in 1 .. array_position(steps, hq_step_of(stg)) - 1 loop
      g := g || jsonb_build_object(steps[i], jsonb_build_object('at', now(), 'by', 'migration'));
    end loop;
    insert into hq_content (title, type, stage, owner, created_by, private, faceless, origin, pillar, hook, script, onscreen,
      caption_draft, caption, product_ids, product, shots, drive_link, edit_link, post_url, publish_date, platforms, brief,
      changes_note, gates, footage_source, created_at)
    values (p.title, 'reel', stg, coalesce(p.editor, p.created_by), p.created_by, not p.shared, true, 'studio_post:' || p.id, pil, p.hook, p.voiceover,
      nullif(concat_ws(E'\n', p.onscreen, case when p.cta is not null then 'الأكشن: ' || p.cta end), ''),
      p.caption, case when stg in ('edit','review','approved','scheduled','posted') then p.caption end,
      p.product_ids, (select h.title from hq_products h where h.id = p.product_ids[1]),
      coalesce(p.shots, '[]'), p.raw_link, p.edit_link, p.post_url, p.post_date, array['instagram','tiktok'],
      nullif(concat_ws(E'\n', 'من استوديو مها: من غير وش في أي فريم.', p.notes), ''),
      case when stg = 'edit' then p.editor_note end, g, 'new_shoot', p.created_at)
    returning id into cid;
    update hq_studio_posts set content_id = cid where id = p.id;
    update hq_studio_ideas set post_id = p.id where id = p.idea_id;
    insert into hq_activity (item_id, actor, action, to_stage, note) values (cid, coalesce(p.created_by, 'mohamed'), 'created', stg, 'اتنقل من استوديو مها');
  end loop;
end $$;

alter table public.hq_studio_posts enable trigger hq_studio_posts_guard;

-- ───────── move the Studio idea bank in ─────────
-- New ideas become private «idea» cards. Ideas already turned into posts moved with their post.
do $$
declare x record; cid uuid; pil text;
begin
  perform set_config('hq.step', '1', true);
  for x in select * from hq_studio_ideas where status = 'new' order by coalesce(ord, 99), created_at loop
    if exists (select 1 from hq_content where origin = 'studio_idea:' || x.id) then continue; end if;
    pil := case x.pillar when 'styling' then 'تنسيقات' when 'story' then 'براند' when 'behind' then 'كواليس' end;
    insert into hq_content (title, type, stage, owner, created_by, private, faceless, origin, pillar, ref_url, brief, platforms, created_at)
    values (left(x.title, 200), 'reel', 'idea', x.created_by, x.created_by, true, true, 'studio_idea:' || x.id, pil,
      case when x.url ~ '^https?://' then x.url end,
      nullif(concat_ws(E'\n',
        case x.source when 'competitor' then 'من المنافسين' when 'shoot' then 'لقيناها في التصوير' when 'story' then 'حكاية البراند' || coalesce(' — الفصل ' || x.ord, '') else 'من أفكارنا' end,
        x.note, case when x.framing is not null then 'الكادرات: ' || x.framing end), ''),
      array['instagram','tiktok'], x.created_at)
    returning id into cid;
    update hq_studio_ideas set status = 'planned' where id = x.id;
    insert into hq_activity (item_id, actor, action, to_stage, note) values (cid, coalesce(x.created_by, 'mohamed'), 'created', 'idea', 'اتنقل من بنك أفكار الاستوديو');
  end loop;
end $$;

-- ───────── move open shoot plans in ─────────
-- Each reference or shot of a plan that isn't done becomes its own card (one piece, one shoot).
-- The plan's call sheet (day, time, place, crew, equipment) is copied onto every card it made.
-- A reference that already has a card copies the call sheet onto that card instead, if it's still before editing.
do $$
declare sh record; e record; cid uuid; cs jsonb; tgt hq_content;
begin
  perform set_config('hq.step', '1', true);
  for sh in select * from hq_shoots where stage not in ('done','archived','selects','publishing') loop
    cs := jsonb_strip_nulls(jsonb_build_object(
      'date', sh.shoot_date, 'time', sh.call_time, 'location', sh.location, 'location_url', sh.location_url,
      'talent', (select string_agg(coalesce(nullif(c->>'name', ''), (select m.name from team_members m where m.id = c->>'member_id')) || coalesce(' (' || nullif(c->>'role', '') || ')', ''), '، ') from jsonb_array_elements(sh.crew) c),
      'props', (select string_agg(x->>'title', '، ') from jsonb_array_elements(sh.equipment) x),
      'notes', nullif(concat_ws(E'\n', sh.brief, sh.notes), '')));
    for e in
      select x, 'shot' as kind from jsonb_array_elements(sh.shots) x where coalesce(x->>'made_item', '') = ''
      union all
      select x, 'idea' from jsonb_array_elements(sh.ideas) x where not coalesce((x->>'shot')::boolean, false)
    loop
      if exists (select 1 from hq_content where origin = 'shoot:' || sh.id || ':' || (e.x->>'id')) then continue; end if;
      if coalesce(e.x->>'item_id', '') <> '' then
        select * into tgt from hq_content where id = (e.x->>'item_id')::uuid;
        if found then
          if tgt.stage in ('idea','script','shoot') and tgt.call_sheet = '{}'::jsonb then
            update hq_content set call_sheet = cs, footage_source = coalesce(footage_source, 'new_shoot') where id = tgt.id;
          end if;
          continue;   -- the reference already lives on its own card (open, posted or archived)
        end if;
      end if;
      insert into hq_content (title, type, stage, owner, created_by, origin, ref_url, product_ids, product, brief, call_sheet, footage_source, platforms)
      values (left(coalesce(nullif(e.x->>'title', ''), sh.title), 200),
        case when e.x->>'type' in ('reel','post','carousel','story','ad','tiktok') then e.x->>'type' else 'reel' end,
        'idea', coalesce(nullif(e.x->>'owner', ''), sh.owner, sh.created_by), coalesce(e.x->>'by', sh.created_by),
        'shoot:' || sh.id || ':' || (e.x->>'id'),
        coalesce(nullif(e.x->>'ref_url', ''), case when coalesce(e.x->>'url', e.x->>'note', '') ~ '^https?://\S+$' then coalesce(e.x->>'url', e.x->>'note') end),
        coalesce((select array_agg(v) from jsonb_array_elements_text(coalesce(e.x->'product_ids', '[]')) v), '{}'),
        (select h.title from hq_products h where h.id = e.x->'product_ids'->>0),
        nullif(concat_ws(E'\n', case when coalesce(e.x->>'note', '') !~ '^https?://' then e.x->>'note' end, 'من خطة التصوير: ' || sh.title), ''),
        cs, 'new_shoot', array['instagram'])
      returning id into cid;
      insert into hq_activity (item_id, actor, action, to_stage, note) values (cid, coalesce(sh.created_by, 'mohamed'), 'created', 'idea', 'اتنقل من خطة التصوير: ' || sh.title);
    end loop;
  end loop;
end $$;
