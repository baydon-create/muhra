-- Applied to the live database as migration 20261208232536 (hq_finance_cash_pipeline).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

-- open Shopify orders by money state, written by shopify-sales: in delivery (fulfilled, not collected), waiting to ship (COD), paid but not shipped
alter table public.hq_fin_settings add column if not exists cash_pipeline jsonb;
