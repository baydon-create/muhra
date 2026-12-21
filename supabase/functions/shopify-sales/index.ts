// Muhra HQ — Shopify sales into the profit & loss statement.
// Totals Shopify orders per month and channel and writes them to public.hq_fin_sales (source = 'shopify').
//   web                  -> web     (the online store)
//   shopify_draft_order  -> social  (orders the team creates from Instagram / WhatsApp DMs)
//   pos                  -> popup   (Shopify POS: store, pop-ups, exhibitions)
//   anything else        -> other
// Cancelled and test orders are left out (refused COD deliveries end up cancelled).
// Refunds count against the month the order was placed in. Pieces taken off an order count as returns even when no
// money went back (a COD order edited before it was paid), the same way Shopify's own sales report counts them.
// Orders changed in the last 3 days pull their own month in too, so a late return still corrects an older month.
// Cost of goods = each variant's unit cost in Shopify (Inventory -> Cost per item) x units kept after refunds.
// Months before hq_fin_settings.start_month are never read.
//
// Cash flow: every successful payment (SALE / CAPTURE) and money back out (REFUND / CHANGE) becomes one row in
// public.hq_fin_cash (source = 'shopify', ref = transaction id), on the day it was processed, in the account mapped
// to its gateway (hq_fin_settings.gateway_map, else the defaults below). Pending COD sales, failed card attempts and
// voids move no money and are skipped. Hourly runs read orders changed in the last 3 days; a backfill reads every
// order changed since start_month.
// Open (not archived, not cancelled) orders are also summed by money state into hq_fin_settings.cash_pipeline:
//   in_delivery    fulfilled, money still outstanding  -> with the courier, not collected yet
//   to_ship        unfulfilled, money outstanding      -> COD orders nobody has shipped yet
//   paid_unshipped unfulfilled, fully paid             -> customer paid, team hasn't prepared it
// Archived orders are paid and collected, so they are not in the pipeline.
// Open orders placed before start_month are ignored: the books start clean from that month.
//
// Callers: pg_cron through public.hq_fin_shopify_kick() with the x-sync-secret header (hq_private.fin_shopify_secret),
// or a signed-in admin from the hub. Uses the same Shopify secrets as shopify-products.
//
// POST { months?: ['2026-12', …] } or { backfill: 12 }   (default: this month and last month, Cairo time)
//   -> { months: [{ month, orders, net, cogs, skipped? }], cash: { rows, since }, note }
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const STATIC_TOKEN = (Deno.env.get('SHOPIFY_ADMIN_TOKEN') ?? '').trim();
const CLIENT_ID = (Deno.env.get('SHOPIFY_CLIENT_ID') ?? '').trim();
const CLIENT_SECRET = (Deno.env.get('SHOPIFY_CLIENT_SECRET') ?? '').trim();
const DOMAIN = (Deno.env.get('SHOPIFY_DOMAIN') ?? '').trim() || 'muhrastore-2.myshopify.com';
const GQL = `https://${DOMAIN}/admin/api/2025-01/graphql.json`;
const TZ = 'Africa/Cairo';

let cachedToken = '';
let cachedUntil = 0;
async function getToken(force = false): Promise<string> {
  if (CLIENT_ID && CLIENT_SECRET) {
    if (!force && cachedToken && Date.now() < cachedUntil) return cachedToken;
    try {
      const r = await fetch(`https://${DOMAIN}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET }),
      });
      if (!r.ok) throw new Error(`token ${r.status}`);
      const d = await r.json();
      cachedToken = d.access_token;
      cachedUntil = Date.now() + (Number(d.expires_in) || 86_399) * 1000 - 600_000;
      return cachedToken;
    } catch (e) {
      if (!STATIC_TOKEN) throw e;
    }
  }
  if (!STATIC_TOKEN) throw new Error('Shopify is not connected: missing SHOPIFY secrets.');
  return STATIC_TOKEN;
}
// deno-lint-ignore no-explicit-any
async function gql(query: string, variables: Record<string, unknown> = {}): Promise<any> {
  const send = (t: string) => fetch(GQL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': t }, body: JSON.stringify({ query, variables }) });
  for (let attempt = 0; attempt < 4; attempt++) {
    let r = await send(await getToken());
    if (r.status === 401 && CLIENT_ID) r = await send(await getToken(true));
    if (r.status === 429) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); continue; }
    if (!r.ok) throw new Error(`Shopify ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const d = await r.json();
    // deno-lint-ignore no-explicit-any
    if (d.errors?.some((e: any) => e.extensions?.code === 'THROTTLED')) { await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1))); continue; }
    if (d.errors) throw new Error('Shopify: ' + JSON.stringify(d.errors).slice(0, 300));
    return d.data;
  }
  throw new Error('Shopify is rate limiting; try again in a minute.');
}

// Small pages: nested line items count toward Shopify's query cost limit.
const ORDERS = `query($q: String!, $after: String) {
  orders(first: 10, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      createdAt sourceName test cancelledAt currentSubtotalLineItemsQuantity
      subtotalPriceSet { shopMoney { amount } }
      currentSubtotalPriceSet { shopMoney { amount } }
      currentTotalPriceSet { shopMoney { amount } }
      currentTotalTaxSet { shopMoney { amount } }
      taxesIncluded
      totalDiscountsSet { shopMoney { amount } }
      totalShippingPriceSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      totalRefundedShippingSet { shopMoney { amount } }
      fulfillments(first: 1) { createdAt }
      refunds(first: 20) { createdAt }
      lineItems(first: 25) { nodes { title variantTitle currentQuantity variant { id } } }
    }
  }
}`;

// Payments only: no line items, so pages can be bigger.
const TXNS = `query($q: String!, $after: String) {
  orders(first: 50, after: $after, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name createdAt sourceName test
      transactions(first: 20) { id kind status gateway processedAt amountSet { shopMoney { amount } } }
    }
  }
}`;
const OPEN = `query($after: String) {
  orders(first: 100, after: $after, query: "status:open test:false", sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name createdAt cancelledAt sourceName displayFulfillmentStatus paymentGatewayNames
      totalOutstandingSet { shopMoney { amount } }
      totalReceivedSet { shopMoney { amount } }
      currentTotalPriceSet { shopMoney { amount } }
      fulfillments(first: 1) { createdAt }
    }
  }
}`;
async function pipeline(start: string) {
  type B = { n: number; amount: number; orders: { name: string; amount: number; date: string; shipped?: string; channel: string; gateway: string }[] };
  const mk = (): B => ({ n: 0, amount: 0, orders: [] });
  const out = { at: new Date().toISOString(), in_delivery: mk(), to_ship: mk(), paid_unshipped: mk() };
  let after: string | null = null;
  for (let page = 0; page < 50; page++) {
    const d = await gql(OPEN, { after });
    for (const o of d.orders.nodes) {
      if (o.cancelledAt) continue;
      const owed = amt(o.totalOutstandingSet), got = amt(o.totalReceivedSet), fulfilled = /FULFILLED/.test(o.displayFulfillmentStatus) && o.displayFulfillmentStatus !== 'UNFULFILLED';
      // Orders placed before the books start are left out entirely: their money is not tracked here.
      if (cairoDay(o.createdAt).slice(0, 7) < start) continue;
      const b = owed > 0 ? (fulfilled ? out.in_delivery : out.to_ship) : (!fulfilled && got > 0 ? out.paid_unshipped : null);
      if (!b) continue;
      const a = owed > 0 ? owed : got;
      b.n++; b.amount = r2(b.amount + a);
      b.orders.push({ name: o.name, amount: r2(a), date: cairoDay(o.createdAt), shipped: o.fulfillments?.[0]?.createdAt ? cairoDay(o.fulfillments[0].createdAt) : undefined, channel: channelOf(o.sourceName), gateway: (o.paymentGatewayNames ?? []).join(', ') });
    }
    if (!d.orders.pageInfo.hasNextPage) break;
    after = d.orders.pageInfo.endCursor;
  }
  return out;
}
const IN_KINDS = new Set(['SALE', 'CAPTURE']), OUT_KINDS = new Set(['REFUND', 'CHANGE']);
function defaultAccount(gateway: string) {
  const g = gateway.toLowerCase();
  if (/cash on delivery|\bcod\b/.test(g)) return 'cod';
  if (/paymob|card|visa|valu|fawry|kashier|accept/.test(g)) return 'paymob';
  if (g === 'cash') return 'cash';
  if (/instapay/.test(g)) return 'instapay';
  if (/wallet|vodafone/.test(g)) return 'wallet';
  if (/bank/.test(g)) return 'bank';
  return 'manual';
}
const cairoDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

// deno-lint-ignore no-explicit-any
async function syncCash(db: any, since: string, start: string, map: Record<string, string>, accounts: Set<string>, stamp: string) {
  const q = `updated_at:>=${since} test:false`;
  const gateways = new Map<string, number>();
  // deno-lint-ignore no-explicit-any
  const rows: any[] = [];
  const touched = new Set<string>();   // months of the orders that changed
  let after: string | null = null, complete = false;
  for (let page = 0; page < 400; page++) {
    const d = await gql(TXNS, { q, after });
    for (const o of d.orders.nodes) {
      if (o.test) continue;
      touched.add(cairoDay(o.createdAt).slice(0, 7));
      for (const t of o.transactions ?? []) {
        if (t.status !== 'SUCCESS' || !(IN_KINDS.has(t.kind) || OUT_KINDS.has(t.kind))) continue;
        const a = amt(t.amountSet);
        if (!a || !t.processedAt) continue;
        const day = cairoDay(t.processedAt);
        if (day.slice(0, 7) < start) continue;
        const gw = t.gateway || 'manual';
        gateways.set(gw, (gateways.get(gw) ?? 0) + 1);
        let acct = map[gw] || defaultAccount(gw);
        if (!accounts.has(acct)) acct = 'manual';
        const out = OUT_KINDS.has(t.kind);
        rows.push({
          txn_date: day, account_id: acct, amount: r2(out ? -a : a), kind: out ? 'refund' : 'sale_receipt',
          channel: channelOf(o.sourceName), source: 'shopify', ref: t.id, counterparty: o.name,
          note: `${gw}${t.kind === 'CHANGE' ? ' · باقي للعميل' : ''}`, created_by: 'shopify', updated_at: stamp,
        });
      }
    }
    if (!d.orders.pageInfo.hasNextPage) { complete = true; break; }
    after = d.orders.pageInfo.endCursor;
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from('hq_fin_cash').upsert(rows.slice(i, i + 500), { onConflict: 'source,ref' });
    if (error) throw error;
  }
  return { rows: rows.length, since, complete, gateways: [...gateways.keys()].sort(), touched: [...touched] };
}

const VARIANTS = `query($after: String) {
  productVariants(first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { id inventoryItem { unitCost { amount } } }
  }
}`;
// variant id -> unit cost (0 when no cost is set)
async function unitCosts() {
  const map = new Map<string, number>();
  let after: string | null = null;
  for (let page = 0; page < 60; page++) {
    const d = await gql(VARIANTS, { after });
    for (const v of d.productVariants.nodes) map.set(v.id, Number(v.inventoryItem?.unitCost?.amount ?? 0) || 0);
    if (!d.productVariants.pageInfo.hasNextPage) break;
    after = d.productVariants.pageInfo.endCursor;
  }
  return map;
}

const ym = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).format(d).slice(0, 7);
function addMonths(m: string, n: number) {
  let y = +m.slice(0, 4), mo = +m.slice(5) + n;
  y += Math.floor((mo - 1) / 12); mo = ((mo - 1) % 12 + 12) % 12 + 1;
  return `${y}-${String(mo).padStart(2, '0')}`;
}
const amt = (x: { shopMoney?: { amount?: string } } | null) => Number(x?.shopMoney?.amount ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
function channelOf(src: string | null) {
  const s = (src || 'web').toLowerCase();
  if (s === 'web') return 'web';
  if (s === 'shopify_draft_order' || /instagram|facebook|whatsapp|tiktok/.test(s)) return 'social';
  if (s === 'pos') return 'popup';
  return 'other';
}

// One order's sales figures, after returns and edits. Net (gross - discounts - returns) = what the customer keeps.
// deno-lint-ignore no-explicit-any
function orderSales(o: any) {
  const disc = amt(o.totalDiscountsSet), refShip = amt(o.totalRefundedShippingSet), refItems = Math.max(0, amt(o.totalRefundedSet) - refShip);
  const placed = amt(o.subtotalPriceSet), now = amt(o.currentSubtotalPriceSet);   // after discounts, before shipping
  const base = Math.max(placed, now);                                             // an edit can also add pieces
  const returns = now > placed ? 0 : Math.max(placed - now, refItems);            // refItems is larger for a goodwill refund
  // shipping still on the order (an edit can remove it): the current total less the pieces and any added tax
  const shipNow = Math.max(0, amt(o.currentTotalPriceSet) - now - (o.taxesIncluded ? 0 : amt(o.currentTotalTaxSet)));
  const shipping = refShip > 0 ? Math.min(shipNow, Math.max(0, amt(o.totalShippingPriceSet) - refShip)) : shipNow;
  // a returned order came back after it shipped; pieces dropped before shipping are only an edit
  const sent = o.fulfillments?.[0]?.createdAt;
  const returned = refItems > 0 || (returns > 0 && !!sent && (o.refunds ?? []).some((r: { createdAt: string }) => r.createdAt > sent));
  return { gross: base + disc, discounts: disc, returns, shipping, returned, units: o.currentSubtotalLineItemsQuantity || 0 };
}

type Tot = { orders: number; units: number; gross: number; discounts: number; returns_value: number; returned_orders: number; shipping_collected: number; cogs: number; cogs_missing_units: number };
async function monthTotals(m: string, costs: Map<string, number>, missing: Map<string, number>) {
  const q = `created_at:>=${m}-01 created_at:<${addMonths(m, 1)}-01 test:false`;   // dates are read in the shop's time zone
  const by: Record<string, Tot> = {};
  let after: string | null = null, seen = 0;
  for (let page = 0; page < 200; page++) {
    const d = await gql(ORDERS, { q, after });
    for (const o of d.orders.nodes) {
      // Shopify's "created_at:<" with a date also returns orders placed on that date, so check the month here
      if (cairoDay(o.createdAt).slice(0, 7) !== m) continue;
      seen++;
      if (o.test || o.cancelledAt) continue;
      const c = channelOf(o.sourceName);
      const t = by[c] ??= { orders: 0, units: 0, gross: 0, discounts: 0, returns_value: 0, returned_orders: 0, shipping_collected: 0, cogs: 0, cogs_missing_units: 0 };
      const s = orderSales(o);
      t.orders++;
      t.units += s.units;
      t.gross += s.gross;
      t.discounts += s.discounts;
      t.shipping_collected += s.shipping;
      t.returns_value += s.returns;
      if (s.returned) t.returned_orders++;
      for (const li of o.lineItems?.nodes ?? []) {
        const q = li.currentQuantity || 0;           // after refunds and removals: returned pieces go back to stock
        if (!q) continue;
        const cost = li.variant ? costs.get(li.variant.id) ?? 0 : 0;
        if (cost > 0) t.cogs += cost * q;
        else {
          t.cogs_missing_units += q;
          const name = [li.title, li.variantTitle].filter(Boolean).join(' / ');
          missing.set(name, (missing.get(name) ?? 0) + q);
        }
      }
    }
    if (!d.orders.pageInfo.hasNextPage) return { by, seen, complete: true };
    after = d.orders.pageInfo.endCursor;
  }
  return { by, seen, complete: false };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // Who is calling: the hourly job (secret header) or an admin in the hub (their session)
  const secret = req.headers.get('x-sync-secret');
  let allowed = false;
  if (secret) {
    const { data } = await db.from('hq_private').select('value').eq('key', 'fin_shopify_secret').maybeSingle();
    allowed = !!data?.value && data.value === secret;
  } else if (req.headers.get('Authorization')) {
    const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization')! } } });
    const { data } = await user.rpc('hq_is_admin');
    allowed = data === true;
  }
  if (!allowed) return json({ error: 'Admins only.' }, 403);

  const body = await req.json().catch(() => ({}));
  const now = ym(new Date());
  let months: string[] = Array.isArray(body.months) ? body.months.filter((m: unknown) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m) && m <= now) : [];
  const back = Math.min(24, Math.max(0, Number(body.backfill) || 0));
  if (back) months = Array.from({ length: back }, (_, i) => addMonths(now, -i));
  if (!months.length) months = [now, addMonths(now, -1)];
  const { data: cfg } = await db.from('hq_fin_settings').select('start_month, gateway_map, gateways').eq('id', 1).maybeSingle();
  const start = String(cfg?.start_month || '2026-11-01').slice(0, 7);
  months = [...new Set(months)].filter((m) => m >= start).slice(0, 24).sort();
  // payments: a backfill (or { cash: 'all' }) re-reads everything since the books start, hourly runs the last 3 days
  const recent = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
  const cashSince = back || body.cash === 'all' ? `${start}-01` : (recent < `${start}-01` ? `${start}-01` : recent);

  const stamp = new Date().toISOString();
  try {
    // Without read_all_orders Shopify only returns the last 60 days; older months would wrongly read as zero.
    const sc = await gql('{ currentAppInstallation { accessScopes { handle } } }');
    // deno-lint-ignore no-explicit-any
    const scopes: string[] = (sc.currentAppInstallation?.accessScopes ?? []).map((s: any) => s.handle);
    if (!scopes.includes('read_orders')) throw new Error('The Shopify app needs the read_orders permission.');
    const allOrders = scopes.includes('read_all_orders');
    const cutoff = new Date(Date.now() - 60 * 86400_000);
    const out: { month: string; orders?: number; net?: number; cogs?: number; skipped?: string }[] = [];
    // payments first: they also tell which older months had an order returned or cancelled since the last runs
    const { data: accts } = await db.from('hq_fin_accounts').select('id');
    // deno-lint-ignore no-explicit-any
    const cash = await syncCash(db, cashSince, start, (cfg?.gateway_map ?? {}) as Record<string, string>, new Set((accts ?? []).map((a: any) => a.id)), stamp);
    if (!back && body.cash !== 'all') {
      const readable = (m: string) => allOrders || new Date(`${m}-01T00:00:00+02:00`) >= cutoff;
      months = [...new Set([...months, ...cash.touched.filter((m) => m >= start && readable(m))])].sort();
    }
    const costs = months.length ? await unitCosts() : new Map<string, number>();
    const missing = new Map<string, number>();   // products sold without a cost, for the hub to list

    for (const m of months) {
      const monthStart = new Date(`${m}-01T00:00:00+02:00`);
      if (!allOrders && monthStart < cutoff) { out.push({ month: m, skipped: 'older than 60 days' }); continue; }
      const { by, complete } = await monthTotals(m, costs, missing);
      if (!complete) { out.push({ month: m, skipped: 'too many orders to read in one run' }); continue; }
      const rows = Object.entries(by).map(([channel, t]) => ({
        month: `${m}-01`, channel, source: 'shopify', synced_at: stamp, updated_at: stamp, created_by: 'shopify',
        orders: t.orders, units: t.units, gross: r2(t.gross), discounts: r2(t.discounts), returns_value: r2(t.returns_value),
        returned_orders: t.returned_orders, shipping_collected: r2(t.shipping_collected),
        cogs: r2(t.cogs), cogs_missing_units: t.cogs_missing_units,
      }));
      if (rows.length) {
        const { error } = await db.from('hq_fin_sales').upsert(rows, { onConflict: 'month,channel,source' });
        if (error) throw error;
      }
      // a channel whose orders were all cancelled this month drops out
      const keep = rows.map((r) => r.channel);
      let del = db.from('hq_fin_sales').delete().eq('month', `${m}-01`).eq('source', 'shopify');
      if (keep.length) del = del.not('channel', 'in', `(${keep.join(',')})`);
      const { error: de } = await del;
      if (de) throw de;
      out.push({ month: m, orders: rows.reduce((a, r) => a + r.orders, 0), net: r2(rows.reduce((a, r) => a + r.gross - r.discounts - r.returns_value, 0)), cogs: r2(rows.reduce((a, r) => a + r.cogs, 0)) });
    }

    const pipe = await pipeline(start);
    const seenGw = [...new Set([...(Array.isArray(cfg?.gateways) ? cfg.gateways : []), ...cash.gateways])].sort();

    const skipped = out.filter((x) => x.skipped);
    const note = skipped.length && !allOrders
      ? `Shopify only shares the last 60 days of orders with this app. To bring older months in, add the read_all_orders permission to the app.`
      : null;
    await db.from('hq_fin_settings').update({ shopify_synced_at: stamp, shopify_error: null, shopify_note: note, gateways: seenGw, cash_pipeline: pipe,
      cost_missing: [...missing].map(([title, units]) => ({ title, units })).sort((a, b) => b.units - a.units).slice(0, 50) }).eq('id', 1);
    return json({ months: out, cash, note });
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 400);
    console.error('shopify-sales', msg);
    await db.from('hq_fin_settings').update({ shopify_error: msg }).eq('id', 1);
    return json({ error: msg }, 502);
  }
});
