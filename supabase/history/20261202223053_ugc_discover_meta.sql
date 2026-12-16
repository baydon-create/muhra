-- Applied to the live database as migration 20261202223053 (ugc_discover_meta).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.ugc_searches drop constraint if exists ugc_searches_kind_check;
alter table public.ugc_searches add constraint ugc_searches_kind_check check (kind = any (array['user', 'hashtag', 'meta']));
alter table public.ugc_discover add column if not exists meta_country text;
alter table public.ugc_discover add column if not exists meta jsonb;
alter table public.ugc_discover add column if not exists in_marketplace boolean not null default false;
