-- Applied to the live database as migration 20261122070013 (hq_touch_search_path).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter function public.hq_touch() set search_path = public;
