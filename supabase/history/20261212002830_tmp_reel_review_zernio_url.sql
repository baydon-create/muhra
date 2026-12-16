-- Applied to the live database as migration 20261212002830 (tmp_reel_review_zernio_url).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.tmp_reel_review add column if not exists zernio_url text, add column if not exists copy_error text;
