-- Applied to the live database as migration 20261202234310 (remove_ugc_discover_meta).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

delete from public.ugc_searches where kind = 'meta';
alter table public.ugc_searches drop constraint if exists ugc_searches_kind_check;
alter table public.ugc_searches add constraint ugc_searches_kind_check check (kind = any (array['user', 'hashtag']));
alter table public.ugc_discover drop column if exists meta_country;
alter table public.ugc_discover drop column if exists meta;
alter table public.ugc_discover drop column if exists in_marketplace;
