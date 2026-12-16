-- Applied to the live database as migration 20261122060829 (hq_competitor_posts_kind).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.


drop function if exists public.hq_top_competitor_posts(int,int,text);
create or replace function public.hq_top_competitor_posts(p_days int default 14, p_limit int default 30, p_format text default null, p_kind text default 'competitor')
returns table(post_id text, username text, kind text, caption text, format text, permalink text, thumb text, posted_at timestamptz, likes int, comments int, views bigint, er numeric)
language sql stable security definer set search_path = public as $$
  select p.id::text, c.username, c.kind, left(p.caption, 400), p.format, p.permalink,
         coalesce(p.thumbnail_url, p.media_url), p.posted_at,
         p.like_count::int, p.comments_count::int, p.view_count::bigint, p.engagement_rate::numeric
  from ci_posts p join ci_competitors c on c.id = p.competitor_id
  where c.is_own = false and c.status = 'active'
    and (p_kind is null or c.kind = p_kind)
    and p.posted_at > now() - make_interval(days => greatest(1, least(p_days, 90)))
    and (p_format is null or p.format = p_format)
  order by p.engagement_rate desc nulls last, p.like_count desc nulls last
  limit greatest(1, least(p_limit, 60));
$$;
grant execute on function public.hq_top_competitor_posts(int,int,text,text) to anon, authenticated;
