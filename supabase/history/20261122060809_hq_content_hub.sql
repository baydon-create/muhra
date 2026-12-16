-- Applied to the live database as migration 20261122060809 (hq_content_hub).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.


create table if not exists public.hq_content (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  type text not null default 'reel' check (type in ('reel','post','carousel','story','ad','tiktok')),
  stage text not null default 'idea' check (stage in ('idea','script','shoot','edit','review','approved','scheduled','posted','archived')),
  owner text,
  helpers text[] not null default '{}',
  due_date date,
  publish_date date,
  platforms text[] not null default '{instagram}',
  pillar text,
  product text,
  brief text,
  script text,
  caption text,
  ref_url text,
  ref_thumb text,
  ref_source text,
  drive_link text,
  files jsonb not null default '[]'::jsonb,
  post_url text,
  changes_note text,
  approved_by text,
  approved_at timestamptz,
  posted_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stage_at timestamptz not null default now()
);
create index if not exists hq_content_stage_idx on public.hq_content(stage);
create index if not exists hq_content_publish_idx on public.hq_content(publish_date);

create table if not exists public.hq_comments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.hq_content(id) on delete cascade,
  author text,
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists hq_comments_item_idx on public.hq_comments(item_id);

create table if not exists public.hq_activity (
  id bigint generated always as identity primary key,
  item_id uuid references public.hq_content(id) on delete cascade,
  actor text,
  action text not null,
  from_stage text,
  to_stage text,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists hq_activity_item_idx on public.hq_activity(item_id);
create index if not exists hq_activity_created_idx on public.hq_activity(created_at);

create or replace function public.hq_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.stage is distinct from old.stage then
    new.stage_at := now();
    if new.stage = 'posted' and new.posted_at is null then new.posted_at := now(); end if;
  end if;
  return new;
end $$;
drop trigger if exists hq_content_touch on public.hq_content;
create trigger hq_content_touch before update on public.hq_content for each row execute function public.hq_touch();

-- same access model as the existing Tasks app tables
alter table public.hq_content enable row level security;
alter table public.hq_comments enable row level security;
alter table public.hq_activity enable row level security;
create policy "allow all" on public.hq_content for all using (true) with check (true);
create policy "allow all" on public.hq_comments for all using (true) with check (true);
create policy "allow all" on public.hq_activity for all using (true) with check (true);

-- read-only competitor feed for the hub (ci_* tables stay locked to Competitor Intel logins)
create or replace function public.hq_top_competitor_posts(p_days int default 14, p_limit int default 30, p_format text default null)
returns table(post_id text, username text, kind text, caption text, format text, permalink text, thumb text, posted_at timestamptz, likes int, comments int, views bigint, er numeric)
language sql stable security definer set search_path = public as $$
  select p.id::text, c.username, c.kind, left(p.caption, 400), p.format, p.permalink,
         coalesce(p.thumbnail_url, p.media_url), p.posted_at,
         p.like_count::int, p.comments_count::int, p.view_count::bigint, p.engagement_rate::numeric
  from ci_posts p join ci_competitors c on c.id = p.competitor_id
  where c.is_own = false and c.status = 'active'
    and p.posted_at > now() - make_interval(days => greatest(1, least(p_days, 90)))
    and (p_format is null or p.format = p_format)
  order by p.engagement_rate desc nulls last, p.like_count desc nulls last
  limit greatest(1, least(p_limit, 60));
$$;

create or replace function public.hq_own_stats(p_days int default 7)
returns table(posts int, reels int, likes bigint, comments bigint, views bigint, reach bigint, saved bigint, shares bigint, avg_er numeric, followers int)
language sql stable security definer set search_path = public as $$
  select count(*)::int, count(*) filter (where p.format='Reel')::int,
         coalesce(sum(p.like_count),0)::bigint, coalesce(sum(p.comments_count),0)::bigint,
         coalesce(sum(p.view_count),0)::bigint, coalesce(sum(p.reach),0)::bigint,
         coalesce(sum(p.saved),0)::bigint, coalesce(sum(p.shares),0)::bigint,
         round(avg(p.engagement_rate)::numeric, 4),
         (select followers::int from ci_competitors where is_own limit 1)
  from ci_posts p join ci_competitors c on c.id = p.competitor_id
  where c.is_own and p.posted_at > now() - make_interval(days => greatest(1, least(p_days, 90)));
$$;
grant execute on function public.hq_top_competitor_posts(int,int,text) to anon, authenticated;
grant execute on function public.hq_own_stats(int) to anon, authenticated;

alter publication supabase_realtime add table public.hq_content, public.hq_comments;
