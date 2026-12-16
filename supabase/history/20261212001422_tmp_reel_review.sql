-- Applied to the live database as migration 20261212001422 (tmp_reel_review).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create table if not exists public.tmp_reel_review (
  ig_media_id text primary key,
  permalink text, ig_timestamp timestamptz, caption text,
  result jsonb, error text, reviewed_at timestamptz default now()
);
alter table public.tmp_reel_review enable row level security;
comment on table public.tmp_reel_review is 'TEMPORARY (Dec 2026): AI review of reels for the winter TikTok calendar. Safe to drop.';
