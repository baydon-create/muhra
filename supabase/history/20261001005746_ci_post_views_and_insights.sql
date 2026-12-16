-- Applied to the live database as migration 20261001005746 (ci_post_views_and_insights).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.ci_posts
  add column if not exists view_count integer,
  add column if not exists reach integer,
  add column if not exists saved integer,
  add column if not exists shares integer,
  add column if not exists total_interactions integer,
  add column if not exists avg_watch_ms integer,
  add column if not exists total_watch_ms bigint,
  add column if not exists insights_at timestamptz;

-- Daily metric history per post (views/likes curve over time)
create table if not exists public.ci_post_stats (
  post_id text not null references public.ci_posts(id) on delete cascade,
  snap_date date not null,
  like_count integer, comments_count integer, view_count integer,
  reach integer, saved integer, shares integer,
  primary key (post_id, snap_date)
);
alter table public.ci_post_stats enable row level security;
drop policy if exists ci_post_stats_read on public.ci_post_stats;
create policy ci_post_stats_read on public.ci_post_stats for select to authenticated using (public.ci_is_member());

create or replace function public.ci_ingest(p_secret text, p_payload jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  cid bigint := (p_payload->>'competitor_id')::bigint;
  prof jsonb := p_payload->'profile';
  f int; n int;
  today date := (now() at time zone 'Africa/Cairo')::date;
begin
  perform public.ci_check_secret(p_secret);
  if nullif(p_payload->>'error','') is not null then
    update public.ci_competitors set last_error=p_payload->>'error', last_fetched_at=now() where id=cid;
    return jsonb_build_object('ok',false,'competitor_id',cid);
  end if;
  f := nullif(prof->>'followers_count','')::int;
  update public.ci_competitors set
    ig_id=prof->>'id', display_name=nullif(prof->>'name',''), biography=prof->>'biography',
    website=prof->>'website', profile_picture_url=prof->>'profile_picture_url',
    followers=f, follows=nullif(prof->>'follows_count','')::int, media_count=nullif(prof->>'media_count','')::int,
    last_fetched_at=now(), last_error=null
  where id=cid;

  insert into public.ci_posts as p (id, competitor_id, caption, media_type, media_product_type, format, permalink, media_url, thumbnail_url, posted_at, like_count, comments_count, engagement_rate, hashtags, updated_at,
    view_count, reach, saved, shares, total_interactions, avg_watch_ms, total_watch_ms, insights_at)
  select x->>'id', cid, x->>'caption', x->>'media_type', x->>'media_product_type',
    case when x->>'media_product_type'='REELS' then 'Reel'
         when x->>'media_type'='CAROUSEL_ALBUM' then 'Carousel'
         when x->>'media_type'='VIDEO' then 'Video' else 'Image' end,
    x->>'permalink', x->>'media_url', x->>'thumbnail_url', (x->>'timestamp')::timestamptz,
    nullif(x->>'like_count','')::int, nullif(x->>'comments_count','')::int,
    case when f > 0 then round(((coalesce(nullif(x->>'like_count','')::int,0)+coalesce(nullif(x->>'comments_count','')::int,0))::numeric / f) * 100, 3) end,
    coalesce((select array_agg(distinct lower(m[1])) from regexp_matches(coalesce(x->>'caption',''), '#([^[:space:]#.,!?،]+)', 'g') m), '{}'),
    now(),
    coalesce(nullif(x->>'view_count','')::int, nullif(x->'insights'->>'views','')::int),
    nullif(x->'insights'->>'reach','')::int, nullif(x->'insights'->>'saved','')::int,
    nullif(x->'insights'->>'shares','')::int, nullif(x->'insights'->>'total_interactions','')::int,
    nullif(x->'insights'->>'ig_reels_avg_watch_time','')::int, nullif(x->'insights'->>'ig_reels_video_view_total_time','')::bigint,
    case when x ? 'insights' then now() end
  from jsonb_array_elements(coalesce(p_payload->'posts','[]'::jsonb)) x
  where x->>'id' is not null
  on conflict (id) do update set
    caption=excluded.caption, like_count=excluded.like_count, comments_count=excluded.comments_count,
    engagement_rate=excluded.engagement_rate, hashtags=excluded.hashtags,
    media_url=coalesce(excluded.media_url,p.media_url), thumbnail_url=coalesce(excluded.thumbnail_url,p.thumbnail_url),
    view_count=coalesce(excluded.view_count,p.view_count), reach=coalesce(excluded.reach,p.reach),
    saved=coalesce(excluded.saved,p.saved), shares=coalesce(excluded.shares,p.shares),
    total_interactions=coalesce(excluded.total_interactions,p.total_interactions),
    avg_watch_ms=coalesce(excluded.avg_watch_ms,p.avg_watch_ms), total_watch_ms=coalesce(excluded.total_watch_ms,p.total_watch_ms),
    insights_at=coalesce(excluded.insights_at,p.insights_at),
    updated_at=now();
  get diagnostics n = row_count;

  -- one history row per post per Cairo day
  insert into public.ci_post_stats as s (post_id, snap_date, like_count, comments_count, view_count, reach, saved, shares)
  select p.id, today, p.like_count, p.comments_count, p.view_count, p.reach, p.saved, p.shares
  from public.ci_posts p
  where p.id in (select x->>'id' from jsonb_array_elements(coalesce(p_payload->'posts','[]'::jsonb)) x)
  on conflict (post_id, snap_date) do update set
    like_count=excluded.like_count, comments_count=excluded.comments_count, view_count=excluded.view_count,
    reach=excluded.reach, saved=excluded.saved, shares=excluded.shares;

  insert into public.ci_snapshots (competitor_id, snap_date, followers, follows, media_count, avg_likes, avg_comments, engagement_rate)
  select cid, today, f,
         nullif(prof->>'follows_count','')::int, nullif(prof->>'media_count','')::int,
         round(avg(t.like_count),1), round(avg(t.comments_count),1),
         case when f > 0 then round(((coalesce(avg(t.like_count),0)+coalesce(avg(t.comments_count),0)) / f) * 100, 3) end
  from (select like_count, comments_count from public.ci_posts where competitor_id=cid order by posted_at desc limit 12) t
  on conflict (competitor_id, snap_date) do update set
    followers=excluded.followers, follows=excluded.follows, media_count=excluded.media_count,
    avg_likes=excluded.avg_likes, avg_comments=excluded.avg_comments, engagement_rate=excluded.engagement_rate;

  return jsonb_build_object('ok',true,'competitor_id',cid,'posts_upserted',n);
end $function$;
