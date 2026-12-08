-- Muhra HQ finance: cash flow.
-- Every money movement lands in one ledger (hq_fin_cash) against a money account (hq_fin_accounts):
--   * expenses   -> trigger on hq_fin_expenses keeps one 'expense' row per expense (out, on spent_on)
--   * payroll    -> trigger on hq_fin_payroll keeps one 'payroll' row per paid line (out = net, on paid_on)
--   * Shopify    -> the shopify-sales edge function writes one row per successful payment / refund transaction
--   * the rest   -> typed in the hub: owner money, loans, transfers between accounts, advances, tax, adjustments
-- Rows that come from expenses, payroll or Shopify are owned by their source and are never edited by hand.
-- Admins only, like the rest of finance.

create table if not exists public.hq_fin_accounts (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(btrim(name)) between 1 and 80),
  type text not null default 'cash' check (type in ('cash','bank','instapay','wallet','gateway','courier','clearing')),
  opening_balance numeric(14,2) not null default 0,
  opening_date date not null default '2026-11-01',
  active boolean not null default true,
  sort integer not null default 0,
  note text,
  created_at timestamptz not null default now()
);

insert into public.hq_fin_accounts (id, name, type, sort, note) values
  ('cash',     'الخزنة (كاش)',            'cash',     1, null),
  ('bank',     'الحساب البنكي',           'bank',     2, null),
  ('instapay', 'InstaPay',                'instapay', 3, null),
  ('wallet',   'فودافون كاش',             'wallet',   4, null),
  ('paymob',   'Paymob (لسه متحوّلش)',     'gateway',  5, 'مدفوعات الكارت بتنزل هنا، وبتتحوّل للبنك لما Paymob يسوّي.'),
  ('cod',      'فلوس الشحن (COD عند الشركة)', 'courier', 6, 'تحصيل عند الاستلام: الفلوس عند شركة الشحن لحد ما تحوّلها.'),
  ('manual',   'تحصيل يدوي Shopify',       'clearing', 7, 'أوردرات اتعلّم عليها مدفوعة يدوي. حدد الحساب الصح من الإعدادات.')
on conflict (id) do nothing;

create table if not exists public.hq_fin_cash (
  id uuid primary key default gen_random_uuid(),
  txn_date date not null,
  account_id text not null references public.hq_fin_accounts(id) on update cascade,
  amount numeric(14,2) not null check (amount <> 0),          -- + money in, - money out
  kind text not null check (kind in ('sale_receipt','refund','other_income','expense','payroll','advance','tax',
                                     'owner_in','owner_out','loan_in','loan_repay','transfer','adjustment','other_out')),
  category text,           -- expense category, or 'payroll'
  channel text,            -- sales channel for receipts / refunds
  source text not null default 'manual' check (source in ('manual','expense','payroll','shopify')),
  ref text,                -- id in the source (expense id, payroll id, Shopify transaction id)
  transfer_id uuid,        -- both legs of a transfer share it
  counterparty text,
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hq_fin_cash_src_ref on public.hq_fin_cash (source, ref);   -- NULL refs (manual rows) never collide
create index if not exists hq_fin_cash_date on public.hq_fin_cash (txn_date);
create index if not exists hq_fin_cash_acct on public.hq_fin_cash (account_id, txn_date);

alter table public.hq_fin_expenses add column if not exists account_id text references public.hq_fin_accounts(id) on update cascade on delete set null;
alter table public.hq_fin_payroll  add column if not exists account_id text references public.hq_fin_accounts(id) on update cascade on delete set null;
-- Shopify payment gateway -> account, e.g. {"Cash on Delivery (COD)": "cod"}; gateways seen by the last sync
alter table public.hq_fin_settings add column if not exists gateway_map jsonb not null default '{}'::jsonb;
alter table public.hq_fin_settings add column if not exists gateways jsonb;

-- payment method -> default account
create or replace function public.hq_fin_method_account(m text) returns text language sql immutable as $$
  select case m when 'cash' then 'cash' when 'instapay' then 'instapay' when 'wallet' then 'wallet' else 'bank' end
$$;

-- expenses -> ledger
create or replace function public.hq_fin_expense_cash() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from hq_fin_cash where source = 'expense' and ref = old.id::text;
    return old;
  end if;
  if coalesce(new.amount, 0) = 0 then
    delete from hq_fin_cash where source = 'expense' and ref = new.id::text;
    return new;
  end if;
  insert into hq_fin_cash (txn_date, account_id, amount, kind, category, source, ref, counterparty, note, created_by, updated_at)
  values (new.spent_on, coalesce(new.account_id, hq_fin_method_account(new.method)), -new.amount, 'expense', new.category,
          'expense', new.id::text, new.vendor, new.note, new.created_by, now())
  on conflict (source, ref) do update set
    txn_date = excluded.txn_date, account_id = excluded.account_id, amount = excluded.amount, category = excluded.category,
    counterparty = excluded.counterparty, note = excluded.note, updated_at = now();
  return new;
end $$;
drop trigger if exists hq_fin_expense_cash on public.hq_fin_expenses;
create trigger hq_fin_expense_cash after insert or update or delete on public.hq_fin_expenses
  for each row execute function public.hq_fin_expense_cash();

-- payroll -> ledger. Net pay is the same formula as payCalc() in hub/finance.js.
create or replace function public.hq_fin_payroll_net(r public.hq_fin_payroll) returns numeric language sql immutable as $$
  select coalesce(r.base,0) + coalesce(r.allowances,0) + coalesce(r.overtime,0) + coalesce(r.commission,0) + coalesce(r.bonus,0)
       - coalesce(r.deductions,0) - round(coalesce(r.base,0) / 30 * coalesce(r.absence_days,0)) - coalesce(r.advances,0)
$$;
create or replace function public.hq_fin_payroll_cash() returns trigger language plpgsql security definer set search_path = public as $$
declare net numeric; who text;
begin
  if tg_op = 'DELETE' then
    delete from hq_fin_cash where source = 'payroll' and ref = old.id::text;
    return old;
  end if;
  net := hq_fin_payroll_net(new);
  if new.status <> 'paid' or net = 0 then
    delete from hq_fin_cash where source = 'payroll' and ref = new.id::text;
    return new;
  end if;
  select coalesce(e.name, '') into who from hq_fin_employees e where e.id = new.employee_id;
  insert into hq_fin_cash (txn_date, account_id, amount, kind, category, source, ref, counterparty, note, created_by, updated_at)
  values (coalesce(new.paid_on, current_date), coalesce(new.account_id, hq_fin_method_account(new.method)), -net, 'payroll', 'payroll',
          'payroll', new.id::text, who, 'مرتب ' || to_char(new.period, 'YYYY-MM'), new.created_by, now())
  on conflict (source, ref) do update set
    txn_date = excluded.txn_date, account_id = excluded.account_id, amount = excluded.amount,
    counterparty = excluded.counterparty, note = excluded.note, updated_at = now();
  return new;
end $$;
drop trigger if exists hq_fin_payroll_cash on public.hq_fin_payroll;
create trigger hq_fin_payroll_cash after insert or update or delete on public.hq_fin_payroll
  for each row execute function public.hq_fin_payroll_cash();

-- rows that already exist
update public.hq_fin_expenses set amount = amount;
update public.hq_fin_payroll set status = status where status = 'paid';

-- admins only
alter table public.hq_fin_accounts enable row level security;
alter table public.hq_fin_cash enable row level security;
revoke all on public.hq_fin_accounts, public.hq_fin_cash from anon;
grant select, insert, update, delete on public.hq_fin_accounts, public.hq_fin_cash to authenticated;
drop policy if exists hq_fin_accounts_admin on public.hq_fin_accounts;
create policy hq_fin_accounts_admin on public.hq_fin_accounts for all to authenticated using (hq_is_admin()) with check (hq_is_admin());
drop policy if exists hq_fin_cash_admin on public.hq_fin_cash;
create policy hq_fin_cash_admin on public.hq_fin_cash for all to authenticated using (hq_is_admin()) with check (hq_is_admin());
-- auto rows can't be added, changed or removed from the hub; only their source (triggers / service role) writes them
drop policy if exists hq_fin_cash_manual_only on public.hq_fin_cash;
create policy hq_fin_cash_manual_only on public.hq_fin_cash as restrictive for insert to authenticated with check (source = 'manual');
drop policy if exists hq_fin_cash_manual_upd on public.hq_fin_cash;
create policy hq_fin_cash_manual_upd on public.hq_fin_cash as restrictive for update to authenticated using (source = 'manual') with check (source = 'manual');
drop policy if exists hq_fin_cash_manual_del on public.hq_fin_cash;
create policy hq_fin_cash_manual_del on public.hq_fin_cash as restrictive for delete to authenticated using (source = 'manual');
revoke execute on function public.hq_fin_expense_cash(), public.hq_fin_payroll_cash() from public, anon, authenticated;

-- open Shopify orders by money state, written by shopify-sales:
-- in delivery (fulfilled, not collected), waiting to ship (unpaid COD), paid but not shipped
alter table public.hq_fin_settings add column if not exists cash_pipeline jsonb;
