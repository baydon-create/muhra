-- Applied to the live database as migration 20261208210406 (hq_finance_cogs_payplans).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

alter table public.hq_fin_sales
  add column if not exists cogs numeric(14,2) not null default 0,
  add column if not exists cogs_missing_units integer not null default 0;
alter table public.hq_fin_settings
  add column if not exists start_month date not null default '2026-11-01';
delete from public.hq_fin_sales where month < '2026-11-01';
alter table public.hq_fin_employees
  add column if not exists pay_plan jsonb not null default '[]'::jsonb;
alter table public.hq_fin_payroll
  add column if not exists parts jsonb not null default '[]'::jsonb;
update public.hq_fin_employees set pay_plan =
  (case when base_salary > 0 then jsonb_build_array(jsonb_build_object('t','fixed','label','مرتب أساسي','amount',base_salary)) else '[]'::jsonb end)
  || (case when allowances > 0 then jsonb_build_array(jsonb_build_object('t','fixed','label','بدلات','amount',allowances)) else '[]'::jsonb end)
  || (case when commission_rate > 0 then jsonb_build_array(jsonb_build_object('t','commission','label','عمولة مبيعات','pct',commission_rate,'threshold',0,'base','net_sales','mode','above')) else '[]'::jsonb end)
where pay_plan = '[]'::jsonb;
