-- Applied to the live database as migration 20261122141619 (hq_publish_apply_safe_backfill).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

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

    -- 2) otherwise an open card about the same product (Shopify product, product field or title).
    --    A folder that is already posted (old content) only claims a finished card, never one still in production.
    if cid is null then
      select hc.id into cid from hq_content hc
      where hc.stage not in ('archived','posted') and hc.publish_folder_id is null
        and (not is_posted or hc.stage in ('review','approved','scheduled'))
        and ( lower(btrim(coalesce(hc.product,''))) = norm
           or lower(btrim(hc.title)) = norm
           or exists (select 1 from hq_products p where p.id = any(hc.product_ids) and lower(btrim(p.title)) = norm) )
      order by array_position(array['approved','scheduled','review','edit','shoot','script','idea'], hc.stage), hc.created_at desc
      limit 1;
      if cid is not null then
        update hq_content set publish_folder_id = q.folder_id where id = cid;
      end if;
    end if;

    -- 3) nothing in the hub yet: the team scheduled it straight in Drive, so add the card
    if cid is null then
      insert into hq_content (title, type, stage, owner, created_by, platforms, publish_date, product, product_ids,
                              publish_folder_id, approved_at, drive_link, stage_data, created_at)
      values (q.product,
              case when q.reels_total > 0 then 'reel' when q.images_total > 1 then 'carousel' when q.images_total = 1 then 'post' else 'story' end,
              'idea', null, 'n8n', array['instagram','facebook'], q.post_date, q.product,
              coalesce((select array_agg(p.id) from hq_products p where lower(btrim(p.title)) = norm), '{}'),
              q.folder_id, now(), 'https://drive.google.com/drive/folders/' || q.folder_id, '{}',
              least(now(), q.post_date::timestamptz))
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
    -- old content: date the post by its folder day, not by the backfill time
    if target = 'posted' and q.post_date < current_date then
      update hq_content set posted_at = q.post_date::timestamptz + interval '12 hours' where id = cid;
    end if;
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
