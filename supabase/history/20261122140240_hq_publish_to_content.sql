-- Applied to the live database as migration 20261122140240 (hq_publish_to_content).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.hq_content add column if not exists publish_folder_id text;
create index if not exists hq_content_publish_folder_idx on public.hq_content (publish_folder_id);

-- Mirrors the n8n Drive publishing queue onto content cards.
-- A product folder in MUHRA SOCIAL/<date>/ means the content is approved and waiting: card -> scheduled.
-- A folder (or all its media) renamed with [POSTED] by the publisher means it is live: card -> posted.
create or replace function public.hq_publish_apply()
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  q record; c record; cid uuid; is_posted boolean; target text; n int := 0;
  norm text;
begin
  for q in select * from hq_publish order by post_date, position loop
    norm := lower(btrim(q.product));
    is_posted := q.posted or (
      (q.images_total + q.stories_total + q.reels_total) > 0 and
      (case when q.images_posted then q.images_total else 0 end) + q.stories_posted + q.reels_posted
        >= q.images_total + q.stories_total + q.reels_total);
    target := case when is_posted then 'posted' else 'scheduled' end;

    -- 1) card already linked to this Drive folder
    select id into cid from hq_content where publish_folder_id = q.folder_id and stage <> 'archived' limit 1;

    -- 2) otherwise an open card about the same product (Shopify product, product field or title)
    if cid is null then
      select hc.id into cid from hq_content hc
      where hc.stage not in ('archived','posted') and hc.publish_folder_id is null
        and ( lower(btrim(coalesce(hc.product,''))) = norm
           or lower(btrim(hc.title)) = norm
           or exists (select 1 from hq_products p where p.id = any(hc.product_ids) and lower(btrim(p.title)) = norm) )
      order by array_position(array['approved','review','edit','shoot','script','idea','scheduled'], hc.stage), hc.created_at desc
      limit 1;
      if cid is not null then
        update hq_content set publish_folder_id = q.folder_id where id = cid;
      end if;
    end if;

    -- 3) nothing in the hub yet: the team scheduled it straight in Drive, so add the card
    if cid is null then
      insert into hq_content (title, type, stage, owner, created_by, platforms, publish_date, product, product_ids,
                              publish_folder_id, approved_at, drive_link, stage_data)
      values (q.product,
              case when q.reels_total > 0 then 'reel' when q.images_total > 1 then 'carousel' when q.images_total = 1 then 'post' else 'story' end,
              'idea', null, 'n8n', array['instagram','facebook'], q.post_date, q.product,
              coalesce((select array_agg(p.id) from hq_products p where lower(btrim(p.title)) = norm), '{}'),
              q.folder_id, now(), 'https://drive.google.com/drive/folders/' || q.folder_id, '{}')
      returning id into cid;
      insert into hq_activity (item_id, actor, action, from_stage, to_stage, note)
        values (cid, 'n8n', 'publish', null, 'idea', 'اتضاف من فولدر النشر على Drive');
    end if;

    select * into c from hq_content where id = cid;
    if c.stage = 'posted' then continue; end if;                    -- never move a published card back
    if c.stage = target and c.publish_date is not distinct from q.post_date then continue; end if;

    update hq_content set
      stage = target,
      publish_date = q.post_date,
      approved_at = coalesce(approved_at, now()),
      changes_note = null,
      drive_link = coalesce(drive_link, 'https://drive.google.com/drive/folders/' || q.folder_id)
    where id = cid;
    if c.stage <> target then
      insert into hq_activity (item_id, actor, action, from_stage, to_stage, note)
        values (cid, 'n8n', 'publish', c.stage, target,
                case when target = 'posted' then 'اتنشر على السوشيال (n8n)' else 'اتحط في طابور النشر ليوم ' || to_char(q.post_date, 'DD/MM') end);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.hq_publish_apply() from public, anon, authenticated;

-- Run it at the end of every n8n queue sync.
create or replace function public.hq_publish_sync(p_secret text, p_root text, p_from date, p_to date, p_items jsonb)
 returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare n int;
begin
  if p_secret is null or p_secret <> (select value from hq_private where key = 'publish_secret') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from hq_publish where post_date between p_from and p_to;
  insert into hq_publish(folder_id, post_date, product, posted, images_total, images_posted, stories_total, stories_posted,
                         reels_total, reels_posted, has_caption, date_folder_id, position, synced_at)
  select x->>'folder_id', (x->>'post_date')::date, x->>'product', coalesce((x->>'posted')::boolean,false),
         coalesce((x->>'images_total')::int,0), coalesce((x->>'images_posted')::boolean,false),
         coalesce((x->>'stories_total')::int,0), coalesce((x->>'stories_posted')::int,0),
         coalesce((x->>'reels_total')::int,0), coalesce((x->>'reels_posted')::int,0),
         coalesce((x->>'has_caption')::boolean,false), x->>'date_folder_id', coalesce((x->>'position')::int,0), now()
  from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) x
  on conflict (folder_id) do update set post_date = excluded.post_date, product = excluded.product, posted = excluded.posted,
    images_total = excluded.images_total, images_posted = excluded.images_posted, stories_total = excluded.stories_total,
    stories_posted = excluded.stories_posted, reels_total = excluded.reels_total, reels_posted = excluded.reels_posted,
    has_caption = excluded.has_caption, date_folder_id = excluded.date_folder_id, position = excluded.position, synced_at = now();
  get diagnostics n = row_count;
  insert into hq_publish_meta(id, synced_at, root_folder_id) values (1, now(), p_root)
    on conflict (id) do update set synced_at = now(), root_folder_id = excluded.root_folder_id;
  begin
    perform hq_publish_apply();
  exception when others then
    raise warning 'hq_publish_apply failed: %', sqlerrm;   -- never break the queue mirror
  end;
  return n;
end $function$;
