-- Applied to the live database as migration 20261202233815 (meta_tokens_seed_hash).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.meta_tokens add column if not exists seed_hash text;
