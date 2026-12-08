-- Finance v2: cost of goods from Shopify unit costs, a start month for the books, flexible pay plans.

-- Sales rows carry the cost of the items sold (Shopify unit cost x units kept after refunds)
alter table public.hq_fin_sales
  add column if not exists cogs numeric(14,2) not null default 0,
  add column if not exists cogs_missing_units integer not null default 0;   -- units sold whose product has no cost in Shopify

-- The books start here; earlier months are ignored and not synced
alter table public.hq_fin_settings
  add column if not exists start_month date not null default '2026-11-01';
delete from public.hq_fin_sales where month < '2026-11-01';

-- Pay plans: a list of components per employee, e.g.
--   {"t":"fixed","label":"مرتب أساسي","amount":10000}
--   {"t":"commission","label":"عمولة مبيعات","pct":2,"threshold":200000,"base":"net_sales","mode":"above"}
--   {"t":"target","label":"بوستات يومية","amount":5000,"target":26,"unit":"يوم (5 بوستات)","rule":"all"}
--   {"t":"per_unit","label":"بالقطعة","rate":50,"unit":"قطعة"}
--   {"t":"daily","label":"يومية","rate":300}
alter table public.hq_fin_employees
  add column if not exists pay_plan jsonb not null default '[]'::jsonb;
-- Each month's payroll line keeps the worked-out parts: [{t,label,amount,qty?,target?,basis?}]
alter table public.hq_fin_payroll
  add column if not exists parts jsonb not null default '[]'::jsonb;

-- Existing employees: carry their salary, allowances and commission into a plan
update public.hq_fin_employees set pay_plan =
  (case when base_salary > 0 then jsonb_build_array(jsonb_build_object('t','fixed','label','مرتب أساسي','amount',base_salary)) else '[]'::jsonb end)
  || (case when allowances > 0 then jsonb_build_array(jsonb_build_object('t','fixed','label','بدلات','amount',allowances)) else '[]'::jsonb end)
  || (case when commission_rate > 0 then jsonb_build_array(jsonb_build_object('t','commission','label','عمولة مبيعات','pct',commission_rate,'threshold',0,'base','net_sales','mode','above')) else '[]'::jsonb end)
where pay_plan = '[]'::jsonb;

-- Products sold in the synced months that have no cost in Shopify: [{title, units}]
alter table public.hq_fin_settings add column if not exists cost_missing jsonb not null default '[]'::jsonb;
