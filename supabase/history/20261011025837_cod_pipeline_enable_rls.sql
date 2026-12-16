-- Applied to the live database as migration 20261011025837 (cod_pipeline_enable_rls).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- Only the cod-api edge function (service role, bypasses RLS) may access this table.
-- No policies on purpose: the public anon/authenticated roles get no access.
alter table public.cod_pipeline enable row level security;
