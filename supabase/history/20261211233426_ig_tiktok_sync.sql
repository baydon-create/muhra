-- Applied to the live database as migration 20261211233426 (ig_tiktok_sync).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

create table if not exists public.ig_tiktok_sync (
  ig_media_id text primary key,
  permalink text,
  caption text,
  ig_timestamp timestamptz,
  status text not null default 'pending' check (status in ('seeded','pending','queued','posted','failed')),
  attempts int not null default 0,
  zernio_post_id text,
  tiktok_url text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.ig_tiktok_sync is 'Instagram reel -> TikTok (Zernio) auto-sync log. One row per reel; written only by edge function ig-tiktok-sync.';
alter table public.ig_tiktok_sync enable row level security;
insert into public.hq_private(key, value)
values ('ig_sync_secret', encode(gen_random_bytes(24), 'hex'))
on conflict (key) do nothing;
