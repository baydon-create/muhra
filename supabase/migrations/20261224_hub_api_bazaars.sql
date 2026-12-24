-- hub_api: safe commands Claude uses to work in the hub when Mohamed asks in chat. First area: bazaars.
-- How to use them: .claude/skills/muhra-hub/SKILL.md
--
-- Where: a separate schema that is not published by the web API. Only the database owner (the Supabase connector) can call it.
-- Writes happen in two steps. Without p_token a command only returns a preview and a token; with that token it saves.
--   The token covers the request and the current data, so what is saved is what was previewed, and the same save cannot run twice.
-- Changes are logged in hq_audit / hq_trash as the system member "claude". Nothing here touches Shopify stock or prices.

-- ───────── who made the change ─────────
insert into public.team_members (id, name, role, color, initials, active, kind)
values ('claude', 'Claude', 'member', '#c15f3c', 'C', false, 'system') on conflict (id) do nothing;

-- a signed-in person always wins; hq.actor is only set while a hub_api command writes
create or replace function public.hq_actor() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select id from public.team_members where user_id = auth.uid() limit 1),
    (select id from public.team_members where auth.uid() is null and kind = 'system' and id = current_setting('hq.actor', true)))
$$;

-- same as before, except that 'skip_system' keeps changes that have a named actor
create or replace function public.hq_audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  mode text := coalesce(tg_argv[0], 'all');
  pk text[] := string_to_array(tg_argv[1], ',');
  uid uuid := auth.uid();
  who text := public.hq_actor();
  o jsonb; n jsonb; d jsonb; ch jsonb := '{}'::jsonb; k text;
begin
  if current_setting('hq.restoring', true) = '1' then return null; end if;
  if tg_op = 'INSERT' and mode = 'changes_only' then return null; end if;
  if tg_op <> 'DELETE' and mode = 'skip_system' and uid is null and who is null then return null; end if;
  if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if k not in ('updated_at', 'synced_at', 'checked_at', 'stage_at') and (o->k) is distinct from (n->k) then
        ch := ch || jsonb_build_object(k, jsonb_build_array(public.hq_audit_cut(o->k), public.hq_audit_cut(n->k)));
      end if;
    end loop;
    if ch = '{}'::jsonb then return null; end if;
  end if;
  d := coalesce(n, o);
  insert into public.hq_audit (actor, actor_uid, tbl, row_key, label, action, changes, data, private)
  values (who, uid, tg_table_name, (select jsonb_object_agg(c, d->c) from unnest(pk) c),
          public.hq_row_label(d), tg_op, case when tg_op = 'UPDATE' then ch end,
          case when tg_op <> 'UPDATE' then public.hq_audit_trim(d) end, public.hq_row_private(tg_table_name, d));
  return null;
end $$;

-- ───────── schema ─────────
create schema if not exists hub_api;
revoke all on schema hub_api from public, anon, authenticated, service_role;
alter default privileges in schema hub_api revoke execute on functions from public;

create or replace function hub_api.today() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Africa/Cairo')::date
$$;

-- every variant that can go to a bazaar (same list as evVariants in hub/events.js)
create or replace view hub_api.variants as
select p.id as product_id, v->>'id' as variant_id, p.title,
  case when v->>'title' = 'Default Title' then null else nullif(v->>'title', '') end as variant_title,
  nullif(v->>'sku', '') as sku, nullif(btrim(v->>'barcode'), '') as barcode,
  (v->>'price')::numeric as price, (v->>'inventory')::int as stock, p.status, p.synced_at
from public.hq_products p cross join lateral jsonb_array_elements(coalesce(p.variants, '[]'::jsonb)) v
where p.status is distinct from 'ARCHIVED';

-- pieces sold per bazaar and variant (same rule as evOfOrder: pinned, else by day, a day ends at 6 am, the later bazaar wins)
create or replace view hub_api.sold as
select o.event_id, l->>'variant_id' as variant_id, sum((l->>'qty')::int)::int as qty
from (
  select case when p.pinned then p.event_id else (
      select e.id from public.hq_events e
      where ((p.placed_at - interval '6 hours') at time zone 'Africa/Cairo')::date between e.starts_on and e.ends_on
      order by e.starts_on desc, e.id limit 1) end as event_id, p.lines
  from public.hq_pos_orders p where not p.cancelled
) o cross join lateral jsonb_array_elements(o.lines) l
where o.event_id is not null and l->>'variant_id' is not null
group by 1, 2;

-- unsold pieces each open bazaar still holds (same rule as evLeft)
create or replace view hub_api.held as
select i.event_id, i.variant_id, greatest(0, i.qty - coalesce(s.qty, 0)) as qty
from public.hq_event_items i join public.hq_events e on e.id = i.event_id
left join hub_api.sold s on s.event_id = i.event_id and s.variant_id = i.variant_id
where e.closed_at is null and e.ends_on >= hub_api.today() - 3;

-- ───────── reading ─────────
-- every word must match the name, colour, size, SKU or barcode; an exact barcode or SKU comes first
create or replace function hub_api.find_products(q text, p_limit int default 40) returns jsonb
language sql stable set search_path = '' as $$
  with t as (select translate(lower(btrim(q)), '٠١٢٣٤٥٦٧٨٩', '0123456789') as q),
  hit as (
    select v.*, (v.barcode = t.q or lower(v.sku) = t.q) is true as exact
    from hub_api.variants v, t
    where t.q <> '' and not exists (
      select 1 from regexp_split_to_table(t.q, '\s+') w
      where strpos(lower(concat_ws(' ', v.title, v.variant_title, v.sku, v.barcode)), w) = 0)
  )
  select jsonb_build_object('total', (select count(*) from hit), 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('variant_id', h.variant_id, 'title', h.title, 'variant', h.variant_title, 'sku', h.sku, 'barcode', h.barcode,
        'price', h.price, 'status', h.status, 'stock', h.stock,
        'left_for_website', h.stock - coalesce((select sum(x.qty) from hub_api.held x where x.variant_id = h.variant_id), 0), 'stock_read_at', h.synced_at)
      order by h.exact desc, h.title, h.variant_title)
    from (select * from hit order by exact desc, title, variant_title limit greatest(1, p_limit)) h), '[]'::jsonb))
$$;

create or replace function hub_api.bazaars() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'place', e.place, 'starts_on', e.starts_on, 'ends_on', e.ends_on,
    'closed', e.closed_at is not null, 'products', i.n, 'pieces', i.qty, 'packed_pieces', i.packed) order by e.starts_on desc, e.id), '[]'::jsonb)
  from public.hq_events e cross join lateral (
    select count(*) n, coalesce(sum(qty), 0) qty, coalesce(sum(qty) filter (where packed), 0) packed from public.hq_event_items where event_id = e.id) i
$$;

create or replace function hub_api.bazaar(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'name', e.name, 'place', e.place, 'starts_on', e.starts_on, 'ends_on', e.ends_on, 'note', e.note,
    'closed', e.closed_at is not null, 'sales_synced_at', e.sales_synced_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('variant_id', i.variant_id, 'title', i.title, 'variant', i.variant_title, 'qty', i.qty,
        'packed', i.packed, 'sold', coalesce(s.qty, 0), 'returned', i.returned_qty, 'stock', v.stock,
        'left_for_website', v.stock - coalesce((select sum(x.qty) from hub_api.held x where x.variant_id = i.variant_id), 0)) order by i.title, i.variant_title)
      from public.hq_event_items i left join hub_api.variants v on v.variant_id = i.variant_id
      left join hub_api.sold s on s.event_id = i.event_id and s.variant_id = i.variant_id where i.event_id = e.id), '[]'::jsonb),
    'costs', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'date', c.spent_on, 'category', c.category, 'amount', c.amount, 'method', c.method,
        'vendor', c.vendor, 'note', c.note) order by c.spent_on, c.created_at) from public.hq_fin_expenses c where c.event_id = e.id), '[]'::jsonb))
  from public.hq_events e where e.id = p_id
$$;

-- ───────── writing ─────────
-- p_changes: [{"variant_id":"…","add":5}, {"variant_id":"…","set":3}]; "set":0 takes the product off the list.
-- One wrong line stops everything.
create or replace function hub_api.bazaar_items(p_id uuid, p_changes jsonb, p_token text default null) returns jsonb
language plpgsql set search_path = '' as $$
declare
  ev public.hq_events; c jsonb; vid text; mode text; num int; v record; it public.hq_event_items; nq int; was int;
  errs jsonb := '[]'; rows jsonb := '[]'; w jsonb; seen text[] := '{}'; tok text; others int; mine int; lft int; r jsonb; is_open boolean;
begin
  select * into ev from public.hq_events where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('bazaar not found')); end if;
  if ev.closed_at is not null then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('this bazaar is closed; reopen it in the hub first')); end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) = 0 then
    return jsonb_build_object('ok', false, 'errors', jsonb_build_array('p_changes must be a non-empty list'));
  end if;
  is_open := ev.ends_on >= hub_api.today() - 3;
  perform 1 from public.hq_event_items where event_id = p_id for update;
  select md5(p_id::text || p_changes::text || coalesce(string_agg(i.id::text || ':' || i.qty || ':' || i.packed, ',' order by i.id), '')) into tok
  from public.hq_event_items i where i.event_id = p_id;

  for c in select * from jsonb_array_elements(p_changes) loop
    vid := c->>'variant_id'; w := '[]';
    mode := case when c ? 'add' and not c ? 'set' then 'add' when c ? 'set' and not c ? 'add' then 'set' end;
    if vid is null or mode is null or coalesce(c->>mode, '') !~ '^\d{1,4}$' or (mode = 'add' and (c->>mode)::int = 0) then
      errs := errs || jsonb_build_array('bad line ' || c::text || ': needs variant_id and either add (1-9999) or set (0-9999)'); continue;
    end if;
    if vid = any(seen) then errs := errs || jsonb_build_array('variant ' || vid || ' is in the request twice'); continue; end if;
    seen := seen || vid; num := (c->>mode)::int;
    select * into v from hub_api.variants x where x.variant_id = vid limit 1;
    select * into it from public.hq_event_items where event_id = p_id and variant_id = vid;
    was := coalesce(it.qty, 0);
    if v.variant_id is null and it.id is null then errs := errs || jsonb_build_array('no product with variant_id ' || vid); continue; end if;
    nq := case mode when 'add' then was + num else num end;
    if v.variant_id is null and nq > was then errs := errs || jsonb_build_array(it.title || ' is archived or deleted in Shopify; cannot take more of it'); continue; end if;
    if nq > 9999 then errs := errs || jsonb_build_array('more than 9999 pieces of ' || v.title); continue; end if;
    if nq = 0 and was = 0 then errs := errs || jsonb_build_array(v.title || ' is not on the list, nothing to remove'); continue; end if;
    select coalesce(sum(h.qty), 0) into others from hub_api.held h where h.variant_id = vid and h.event_id <> p_id;
    select greatest(0, nq - coalesce((select s.qty from hub_api.sold s where s.event_id = p_id and s.variant_id = vid), 0)) into mine;
    lft := v.stock - others - case when is_open then mine else 0 end;
    if nq > 0 and lft < 0 then w := w || jsonb_build_array('over_stock'); elsif nq > 0 and lft = 0 then w := w || jsonb_build_array('none_left_for_website'); end if;
    if v.status = 'DRAFT' then w := w || jsonb_build_array('draft_product'); end if;
    if it.packed and nq <> was then w := w || jsonb_build_array(case when nq = 0 then 'already_packed' else 'will_need_packing_again' end); end if;
    if nq = 0 and it.returned_qty is not null then w := w || jsonb_build_array('return_already_counted'); end if;
    if nq = was then w := w || jsonb_build_array('no_change'); end if;
    rows := rows || jsonb_build_array(jsonb_build_object('variant_id', vid, 'title', coalesce(v.title, it.title),
      'variant', case when v.variant_id is null then it.variant_title else v.variant_title end,
      'before', was, 'after', nq, 'stock', v.stock, 'left_for_website', lft, 'stock_read_at', v.synced_at, 'warnings', w));
  end loop;

  if errs <> '[]' then return jsonb_build_object('ok', false, 'errors', errs); end if;
  if p_token is null then return jsonb_build_object('ok', true, 'saved', false, 'bazaar', ev.name, 'rows', rows, 'token', tok); end if;
  if p_token <> tok then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('the list or the request changed since the preview (or it was already saved); nothing was saved now, preview again')); end if;

  perform set_config('hq.actor', 'claude', true);
  for r in select * from jsonb_array_elements(rows) loop
    vid := r->>'variant_id'; nq := (r->>'after')::int; was := (r->>'before')::int;
    if nq = was then continue;
    elsif nq = 0 then delete from public.hq_event_items where event_id = p_id and variant_id = vid;
    elsif was > 0 then update public.hq_event_items set qty = nq, packed = false where event_id = p_id and variant_id = vid;
    else insert into public.hq_event_items (event_id, product_id, variant_id, title, variant_title, qty, created_by)
      select p_id, x.product_id, x.variant_id, x.title, x.variant_title, nq, 'claude' from hub_api.variants x where x.variant_id = vid limit 1;
    end if;
  end loop;
  perform set_config('hq.actor', '', true);
  return jsonb_build_object('ok', true, 'saved', true, 'bazaar', ev.name, 'rows', rows);
end $$;

-- p_id null = new bazaar. p_fields: name, place, starts_on, ends_on, note (only the ones to change when editing).
create or replace function hub_api.bazaar_save(p_id uuid, p_fields jsonb, p_token text default null) returns jsonb
language plpgsql set search_path = '' as $$
declare o public.hq_events; n public.hq_events; f jsonb := coalesce(p_fields, '{}'); bad text; tok text; w jsonb := '[]'; errs jsonb := '[]';
begin
  if jsonb_typeof(f) <> 'object' then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('p_fields must be an object')); end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(f) k where k not in ('name', 'place', 'starts_on', 'ends_on', 'note');
  if bad is not null then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('unknown fields: ' || bad)); end if;
  lock table public.hq_events in share row exclusive mode;
  if p_id is not null then
    select * into o from public.hq_events where id = p_id;
    if not found then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('bazaar not found')); end if;
  end if;
  begin
    n := jsonb_populate_record(o, f);
  exception when others then return jsonb_build_object('ok', false, 'errors', jsonb_build_array(sqlerrm)); end;
  n.name := btrim(n.name); n.place := nullif(btrim(n.place), ''); n.note := nullif(btrim(n.note), '');
  if p_id is null then n.ends_on := coalesce(n.ends_on, n.starts_on); end if;
  if coalesce(length(n.name), 0) not between 1 and 120 then errs := errs || jsonb_build_array('name: 1 to 120 letters'); end if;
  if length(n.place) > 200 then errs := errs || jsonb_build_array('place: at most 200 letters'); end if;
  if length(n.note) > 2000 then errs := errs || jsonb_build_array('note: at most 2000 letters'); end if;
  if n.starts_on is null or n.ends_on is null then errs := errs || jsonb_build_array('starts_on and ends_on are needed');
  elsif n.ends_on < n.starts_on or n.ends_on > n.starts_on + 60 then errs := errs || jsonb_build_array('ends_on must be 0 to 60 days after starts_on'); end if;
  if errs <> '[]' then return jsonb_build_object('ok', false, 'errors', errs); end if;
  if exists (select 1 from public.hq_events e where e.id is distinct from p_id and lower(btrim(e.name)) = lower(n.name)) then w := w || jsonb_build_array('same_name_exists'); end if;
  if exists (select 1 from public.hq_events e where e.id is distinct from p_id and e.starts_on <= n.ends_on and e.ends_on >= n.starts_on) then w := w || jsonb_build_array('dates_overlap_another_bazaar'); end if;
  if n.ends_on < hub_api.today() then w := w || jsonb_build_array('in_the_past'); end if;
  if p_id is not null and (n.starts_on, n.ends_on) is distinct from (o.starts_on, o.ends_on) and exists (select 1 from hub_api.sold where event_id = p_id) then w := w || jsonb_build_array('sales_may_move'); end if;
  select md5(coalesce(p_id::text, 'new') || f::text || coalesce(string_agg(concat_ws('|', e.id, e.name, e.place, e.starts_on, e.ends_on, e.note), ',' order by e.id), '')) into tok from public.hq_events e;
  if p_token is not null and p_token <> tok then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('bazaars or the request changed since the preview (or it was already saved); nothing was saved now, preview again')); end if;
  if p_token is not null then
    perform set_config('hq.actor', 'claude', true);
    if p_id is null then
      insert into public.hq_events (name, place, starts_on, ends_on, note, created_by) values (n.name, n.place, n.starts_on, n.ends_on, n.note, 'claude') returning * into n;
    else
      -- new days: the hub reads the sales again
      update public.hq_events set name = n.name, place = n.place, starts_on = n.starts_on, ends_on = n.ends_on, note = n.note,
        sales_synced_at = case when (n.starts_on, n.ends_on) is distinct from (o.starts_on, o.ends_on) then null else sales_synced_at end
      where id = p_id returning * into n;
    end if;
    perform set_config('hq.actor', '', true);
  end if;
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'saved', p_token is not null, 'warnings', w,
    'before', case when p_id is not null then jsonb_build_object('name', o.name, 'place', o.place, 'starts_on', o.starts_on, 'ends_on', o.ends_on, 'note', o.note) end,
    'after', jsonb_build_object('id', n.id, 'name', n.name, 'place', n.place, 'starts_on', n.starts_on, 'ends_on', n.ends_on, 'note', n.note),
    'token', case when p_token is null then tok end));
end $$;

-- p_fields: amount, category (booth, transport, event_staff, packaging, equipment, gifting, misc), method (cash, bank, instapay, wallet, card), spent_on, vendor, note.
-- The cost is an ordinary expense, so it is in the monthly statement and cash flow too.
create or replace function hub_api.bazaar_cost_add(p_id uuid, p_fields jsonb, p_token text default null) returns jsonb
language plpgsql set search_path = '' as $$
declare ev public.hq_events; f jsonb := coalesce(p_fields, '{}'); bad text; tok text; errs jsonb := '[]'; w jsonb := '[]'; amt numeric; d date; new_id uuid; ven text; nt text;
begin
  select * into ev from public.hq_events where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('bazaar not found')); end if;
  if jsonb_typeof(f) <> 'object' then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('p_fields must be an object')); end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(f) k where k not in ('amount', 'category', 'method', 'spent_on', 'vendor', 'note');
  if bad is not null then errs := errs || jsonb_build_array('unknown fields: ' || bad); end if;
  begin amt := round((f->>'amount')::numeric, 2); d := coalesce((f->>'spent_on')::date, hub_api.today());
  exception when others then return jsonb_build_object('ok', false, 'errors', jsonb_build_array(sqlerrm)); end;
  if amt is null or not (amt > 0 and amt < 100000000) then errs := errs || jsonb_build_array('amount must be more than 0'); end if;
  if coalesce(f->>'category', '') not in ('booth', 'transport', 'event_staff', 'packaging', 'equipment', 'gifting', 'misc') then errs := errs || jsonb_build_array('category is missing or unknown'); end if;
  if coalesce(f->>'method', '') not in ('cash', 'bank', 'instapay', 'wallet', 'card') then errs := errs || jsonb_build_array('method is missing or unknown'); end if;
  if d > hub_api.today() then errs := errs || jsonb_build_array('spent_on is in the future'); end if;
  ven := nullif(btrim(f->>'vendor'), ''); nt := nullif(btrim(f->>'note'), '');
  if length(ven) > 120 then errs := errs || jsonb_build_array('vendor: at most 120 letters'); end if;
  if length(nt) > 500 then errs := errs || jsonb_build_array('note: at most 500 letters'); end if;
  if errs <> '[]' then return jsonb_build_object('ok', false, 'errors', errs); end if;
  if exists (select 1 from public.hq_fin_expenses x where x.event_id = p_id and x.amount = amt and x.category = f->>'category') then w := w || jsonb_build_array('same_cost_exists'); end if;
  select md5(p_id::text || f::text || d::text || coalesce(string_agg(x.id::text, ',' order by x.id), '')) into tok from public.hq_fin_expenses x where x.event_id = p_id;
  if p_token is not null then
    if p_token <> tok then return jsonb_build_object('ok', false, 'errors', jsonb_build_array('costs or the request changed since the preview (or it was already saved); nothing was saved now, preview again')); end if;
    perform set_config('hq.actor', 'claude', true);
    insert into public.hq_fin_expenses (event_id, amount, category, method, spent_on, vendor, note, created_by)
    values (p_id, amt, f->>'category', f->>'method', d, ven, nt, 'claude') returning id into new_id;
    perform set_config('hq.actor', '', true);
  end if;
  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'saved', p_token is not null, 'bazaar', ev.name, 'warnings', w,
    'cost', jsonb_build_object('id', new_id, 'amount', amt, 'category', f->>'category', 'method', f->>'method', 'spent_on', d, 'vendor', ven, 'note', nt),
    'token', case when p_token is null then tok end));
end $$;

revoke all on all functions in schema hub_api from public, anon, authenticated, service_role;
revoke all on all tables in schema hub_api from public, anon, authenticated, service_role;
