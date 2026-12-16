-- Applied to the live database as migration 20261122144911 (hq_link_previews).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- Rich previews for reference links (Instagram, TikTok, YouTube, any page), shared by the whole hub.
create table if not exists public.hq_link_previews (
  url text primary key,              -- normalized link
  platform text,                     -- instagram | tiktok | youtube | web
  status text not null default 'ok', -- ok | partial | failed
  account text,                      -- @handle or site / channel name
  title text,                        -- caption / page title
  thumb text,                        -- permanent copy in storage
  views bigint, likes bigint, comments bigint, shares bigint,
  format text,                       -- Reel / Carousel / Image / Video
  posted_at timestamptz,
  source text,                       -- tracked | apify | oembed | og
  error text,
  fetched_at timestamptz not null default now()
);
alter table public.hq_link_previews enable row level security;
create policy hq_link_previews_read on public.hq_link_previews for select to authenticated using (hq_is_member());
alter publication supabase_realtime add table public.hq_link_previews;
