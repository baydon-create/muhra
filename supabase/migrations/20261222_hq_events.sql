-- Events (البازارات): preparation list, POS sales, costs and return count for bazaars and pop-ups.
-- Who: admins, and members with team_members.can_events (events only; the finance pages stay admin-only).
-- Sales are copied from Shopify POS by the events-shopify edge function; Shopify itself takes sold pieces off stock.
-- Costs are ordinary hq_fin_expenses rows with event_id set, so they are in the monthly statement and cash flow too.

alter table public.team_members add column if not exists can_events boolean not null default false;
update public.team_members set can_events = true where id in ('asmaa', 'donia') and not can_events;

create or replace function public.hq_events_ok() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.team_members where user_id = auth.uid() and active and (role = 'admin' or can_events))
$$;
revoke all on function public.hq_events_ok() from public, anon;
grant execute on function public.hq_events_ok() to authenticated;

create table if not exists public.hq_events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  place text check (place is null or length(place) <= 200),
  starts_on date not null,
  ends_on date not null,
  note text check (note is null or length(note) <= 2000),
  closed_at timestamptz,
  sales_synced_at timestamptz,
  created_by text references public.team_members(id) on update cascade on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on <= starts_on + 60)
);
create index if not exists hq_events_starts_idx on public.hq_events (starts_on desc);
create index if not exists hq_events_created_by_idx on public.hq_events (created_by);

create table if not exists public.hq_event_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.hq_events(id) on delete cascade,
  product_id text not null,            -- Shopify numeric ids; names are kept so the list survives a deleted product
  variant_id text not null,
  title text not null,
  variant_title text,
  qty integer not null default 1 check (qty between 1 and 9999),
  packed boolean not null default false,
  returned_qty integer check (returned_qty is null or returned_qty between 0 and 9999),   -- null = not counted yet
  created_by text references public.team_members(id) on update cascade on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, variant_id)
);
create index if not exists hq_event_items_created_by_idx on public.hq_event_items (created_by);

-- One row per Shopify POS order. A sale belongs to the event whose days it falls in (until 6 am after the last day),
-- unless someone moved it: then pinned = true and event_id says where (null = no event).
create table if not exists public.hq_pos_orders (
  order_id text primary key,
  name text not null,
  placed_at timestamptz not null,
  cancelled boolean not null default false,
  net numeric(14,2) not null default 0,       -- what the customer keeps, after discounts and returns
  discounts numeric(14,2) not null default 0,
  payments jsonb not null default '{}'::jsonb, -- { gateway: amount }
  lines jsonb not null default '[]'::jsonb,    -- [{ variant_id, title, variant_title, qty, cost }]
  event_id uuid references public.hq_events(id) on delete set null,
  pinned boolean not null default false,
  synced_at timestamptz not null default now()
);
create index if not exists hq_pos_orders_placed_idx on public.hq_pos_orders (placed_at desc);
create index if not exists hq_pos_orders_event_idx on public.hq_pos_orders (event_id);

alter table public.hq_fin_expenses add column if not exists event_id uuid references public.hq_events(id) on delete set null;
create index if not exists hq_fin_expenses_event_idx on public.hq_fin_expenses (event_id);

-- ───────── access ─────────
alter table public.hq_events enable row level security;
alter table public.hq_event_items enable row level security;
alter table public.hq_pos_orders enable row level security;
revoke all on public.hq_events, public.hq_event_items, public.hq_pos_orders from anon, authenticated;
grant select, insert, update, delete on public.hq_events, public.hq_event_items to authenticated;
grant select on public.hq_pos_orders to authenticated;
grant update (event_id, pinned) on public.hq_pos_orders to authenticated;   -- moving a sale; the figures come only from Shopify

drop policy if exists hq_events_all on public.hq_events;
create policy hq_events_all on public.hq_events for all to authenticated
  using ((select public.hq_events_ok())) with check ((select public.hq_events_ok()));
drop policy if exists hq_event_items_all on public.hq_event_items;
create policy hq_event_items_all on public.hq_event_items for all to authenticated
  using ((select public.hq_events_ok())) with check ((select public.hq_events_ok()));
drop policy if exists hq_pos_orders_read on public.hq_pos_orders;
create policy hq_pos_orders_read on public.hq_pos_orders for select to authenticated using ((select public.hq_events_ok()));
drop policy if exists hq_pos_orders_move on public.hq_pos_orders;
create policy hq_pos_orders_move on public.hq_pos_orders for update to authenticated
  using ((select public.hq_events_ok())) with check ((select public.hq_events_ok()));

-- event managers reach only expenses that belong to an event; every other expense stays admin-only
drop policy if exists hq_fin_expenses_event_read on public.hq_fin_expenses;
create policy hq_fin_expenses_event_read on public.hq_fin_expenses for select to authenticated
  using (event_id is not null and (select public.hq_events_ok()));
drop policy if exists hq_fin_expenses_event_add on public.hq_fin_expenses;
create policy hq_fin_expenses_event_add on public.hq_fin_expenses for insert to authenticated
  with check (event_id is not null and (select public.hq_events_ok()) and created_by = (select public.hq_me()));
drop policy if exists hq_fin_expenses_event_edit on public.hq_fin_expenses;
create policy hq_fin_expenses_event_edit on public.hq_fin_expenses for update to authenticated
  using (event_id is not null and (select public.hq_events_ok())) with check (event_id is not null and (select public.hq_events_ok()));
drop policy if exists hq_fin_expenses_event_del on public.hq_fin_expenses;
create policy hq_fin_expenses_event_del on public.hq_fin_expenses for delete to authenticated
  using (event_id is not null and (select public.hq_events_ok()));

-- ───────── dates, activity log, trash, live updates ─────────
drop trigger if exists hq_set_updated_at on public.hq_events;
create trigger hq_set_updated_at before update on public.hq_events for each row execute function public.hq_set_updated_at();
drop trigger if exists hq_set_updated_at on public.hq_event_items;
create trigger hq_set_updated_at before update on public.hq_event_items for each row execute function public.hq_set_updated_at();
drop trigger if exists hq_audit on public.hq_events;
create trigger hq_audit after insert or update or delete on public.hq_events for each row execute function public.hq_audit_row('skip_system', 'id');
drop trigger if exists hq_audit on public.hq_event_items;
create trigger hq_audit after insert or update or delete on public.hq_event_items for each row execute function public.hq_audit_row('skip_system', 'id');
drop trigger if exists hq_trash on public.hq_events;
create trigger hq_trash before delete on public.hq_events for each row execute function public.hq_trash_row('id');
drop trigger if exists hq_trash on public.hq_event_items;
create trigger hq_trash before delete on public.hq_event_items for each row execute function public.hq_trash_row('id');

do $$ declare t text; begin
  foreach t in array array['hq_events', 'hq_event_items'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
