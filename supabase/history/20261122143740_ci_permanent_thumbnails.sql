-- Applied to the live database as migration 20261122143740 (ci_permanent_thumbnails).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- Permanent, small copies of competitor post thumbnails (Instagram CDN links expire after a few days).
alter table public.ci_posts add column if not exists thumb_url text;
alter table public.ci_posts add column if not exists thumb_tries int not null default 0;
alter table public.ci_posts add column if not exists thumb_error text;
alter table public.ci_posts add column if not exists thumb_tried_at timestamptz;
create index if not exists ci_posts_thumb_todo_idx on public.ci_posts (posted_at desc) where thumb_url is null;

insert into storage.buckets (id, name, public) values ('ci-thumbs', 'ci-thumbs', true) on conflict (id) do nothing;

-- secret the scheduled job uses to call the archiver
insert into public.hq_private (key, value) values ('ci_thumb_secret', encode(extensions.gen_random_bytes(24), 'hex'))
  on conflict (key) do nothing;

-- the "quick ideas" page shows the permanent copy first
create or replace function public.hq_top_competitor_posts(p_days integer DEFAULT 14, p_limit integer DEFAULT 30, p_format text DEFAULT NULL::text, p_kind text DEFAULT 'competitor'::text)
 RETURNS TABLE(post_id text, username text, kind text, caption text, format text, permalink text, thumb text, posted_at timestamp with time zone, likes integer, comments integer, views bigint, er numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select p.id::text, c.username, c.kind, left(p.caption, 400), p.format, p.permalink,
         coalesce(p.thumb_url, p.thumbnail_url, p.media_url), p.posted_at,
         p.like_count::int, p.comments_count::int, p.view_count::bigint, p.engagement_rate::numeric
  from ci_posts p join ci_competitors c on c.id = p.competitor_id
  where public.hq_is_member()
    and c.is_own = false and c.status = 'active'
    and (p_kind is null or c.kind = p_kind)
    and p.posted_at > now() - make_interval(days => greatest(1, least(p_days, 90)))
    and (p_format is null or p.format = p_format)
  order by p.engagement_rate desc nulls last, p.like_count desc nulls last
  limit greatest(1, least(p_limit, 60));
$function$;
