-- Finance (المالية): sales by channel, expenses, employees, monthly payroll and settings.
-- Feeds the profit & loss statement in hub/finance.js. Admins only: nobody else can read or write a row.

do $$ begin
  if not exists (select 1 from pg_proc where proname = 'hq_is_admin' and pronamespace = 'public'::regnamespace) then
    execute $f$
      create function public.hq_is_admin() returns boolean language sql stable security definer set search_path = public as $b$
        select exists(select 1 from public.team_members where user_id = auth.uid() and active and role = 'admin')
      $b$;
    $f$;
  end if;
end $$;

-- Sales: one row per month and channel (web store, Instagram / WhatsApp, pop-ups, wholesale…)
create table if not exists public.hq_fin_sales (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  channel text not null default 'web' check (channel in ('web','social','popup','wholesale','other')),
  orders integer not null default 0 check (orders >= 0),
  units integer not null default 0 check (units >= 0),
  gross numeric(14,2) not null default 0 check (gross >= 0),
  discounts numeric(14,2) not null default 0 check (discounts >= 0),
  returns_value numeric(14,2) not null default 0 check (returns_value >= 0),
  returned_orders integer not null default 0 check (returned_orders >= 0),
  shipping_collected numeric(14,2) not null default 0 check (shipping_collected >= 0),
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (month, channel)
);

-- Expenses: each payment, filed under a fashion-brand category (fabric, workshop, shipping, ads, rent…)
create table if not exists public.hq_fin_expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null default current_date,
  category text not null check (length(category) between 1 and 40),
  amount numeric(14,2) not null check (amount >= 0),
  vendor text,
  method text not null default 'cash' check (method in ('cash','bank','instapay','wallet','card')),
  recurring boolean not null default false,
  receipt_url text,
  note text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists hq_fin_expenses_date_idx on public.hq_fin_expenses(spent_on);

-- Employees on payroll (may or may not have a hub account)
create table if not exists public.hq_fin_employees (
  id uuid primary key default gen_random_uuid(),
  member_id text,
  name text not null check (length(btrim(name)) between 1 and 120),
  role text,
  employment text not null default 'full' check (employment in ('full','part','free')),
  base_salary numeric(12,2) not null default 0 check (base_salary >= 0),
  allowances numeric(12,2) not null default 0 check (allowances >= 0),
  commission_rate numeric(5,2) not null default 0 check (commission_rate between 0 and 100),
  start_date date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Payroll: one line per employee per month
create table if not exists public.hq_fin_payroll (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hq_fin_employees(id) on delete cascade,
  period date not null check (extract(day from period) = 1),
  base numeric(12,2) not null default 0,
  allowances numeric(12,2) not null default 0,
  overtime numeric(12,2) not null default 0,
  commission numeric(12,2) not null default 0,
  bonus numeric(12,2) not null default 0,
  deductions numeric(12,2) not null default 0,
  absence_days numeric(4,1) not null default 0 check (absence_days between 0 and 31),
  advances numeric(12,2) not null default 0,
  status text not null default 'draft' check (status in ('draft','approved','paid')),
  paid_on date,
  method text check (method is null or method in ('cash','bank','instapay','wallet','card')),
  note text,
  created_by text,
  updated_at timestamptz not null default now(),
  unique (employee_id, period)
);

-- Settings: estimated income-tax rate and monthly budget per expense category
create table if not exists public.hq_fin_settings (
  id integer primary key default 1 check (id = 1),
  currency text not null default 'EGP',
  tax_rate numeric(5,2) not null default 22.5 check (tax_rate between 0 and 100),
  budgets jsonb not null default '{}',
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.hq_fin_settings (id) values (1) on conflict do nothing;

-- Access: admins only
do $$ declare t text; begin
  foreach t in array array['hq_fin_sales','hq_fin_expenses','hq_fin_employees','hq_fin_payroll','hq_fin_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (hq_is_admin()) with check (hq_is_admin())', t || '_admin', t);
  end loop;
end $$;
