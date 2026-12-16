-- Applied to the live database as migration 20261208221937 (hq_finance_cashflow_index).
-- Exported from supabase_migrations.schema_migrations; this is the exact SQL that ran.

drop index if exists public.hq_fin_cash_src_ref;
create unique index hq_fin_cash_src_ref on public.hq_fin_cash (source, ref);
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
revoke execute on function public.hq_fin_expense_cash(), public.hq_fin_payroll_cash() from public, anon, authenticated;
