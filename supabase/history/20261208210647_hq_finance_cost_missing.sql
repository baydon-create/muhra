-- Applied to the live database as migration 20261208210647 (hq_finance_cost_missing).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.hq_fin_settings add column if not exists cost_missing jsonb not null default '[]'::jsonb;
