// Muhra HQ — Shopify side of the events (bazaars) section.
//
// POST { action: 'sales', event_id }  copies Shopify POS orders around the event's days into public.hq_pos_orders
//        (which event a sale counts for is decided in the hub: by date, or pinned by hand)
// POST { action: 'barcodes', variant_ids: [...] }  gives each variant that has no barcode a unique 8-digit one and
//        saves it in Shopify. A variant that already has a barcode is never changed.
// POST { action: 'check' }  -> which Shopify permissions the app has
//
// Callers: a signed-in admin or member with can_events (hq_events_ok), or the server with the x-sync-secret header.
// Stock is never written here: Shopify takes POS sales off the location by itself.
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
  let r = await send(await getToken());
  if (r.status === 401 && CLIENT_ID) r = await send(await getToken(true));
  if (!r.ok) throw new Error(`Shopify ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const d = await r.json();
  if (d.errors) throw new Error('Shopify: ' + JSON.stringify(d.errors).slice(0, 300));
  return d.data;
}

const tail = (gid: string) => String(gid).split('/').pop()!;
const amt = (x: { shopMoney?: { amount?: string } } | null) => Number(x?.shopMoney?.amount ?? 0) || 0;
const r2 = (n: number) => Math.round(n * 100) / 100;

async function scopes(): Promise<string[]> {
  const d = await gql('{ currentAppInstallation { accessScopes { handle } } }');
  // deno-lint-ignore no-explicit-any
  return (d.currentAppInstallation?.accessScopes ?? []).map((s: any) => s.handle);
}

// ───────── sales ─────────
const ORDERS = `query($q: String!, $after: String) {
  orders(first: 20, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt sourceName test cancelledAt
      subtotalPriceSet { shopMoney { amount } }
      currentSubtotalPriceSet { shopMoney { amount } }
      totalDiscountsSet { shopMoney { amount } }
      totalRefundedSet { shopMoney { amount } }
      totalRefundedShippingSet { shopMoney { amount } }
      transactions(first: 20) { kind status gateway amountSet { shopMoney { amount } } }
      lineItems(first: 50) { nodes { title variantTitle currentQuantity variant { id inventoryItem { unitCost { amount } } } } }
    }
  }
}`;
// deno-lint-ignore no-explicit-any
function orderRow(o: any, stamp: string) {
  // same rule as shopify-sales: returns are the pieces taken off, or the money given back if that is more
  const placed = amt(o.subtotalPriceSet), now = amt(o.currentSubtotalPriceSet);
  const refItems = Math.max(0, amt(o.totalRefundedSet) - amt(o.totalRefundedShippingSet));
  const net = now > placed ? now : placed - Math.max(placed - now, refItems);
  const payments: Record<string, number> = {};
  for (const t of o.transactions ?? []) {
    if (t.status !== 'SUCCESS') continue;
    const sign = t.kind === 'SALE' || t.kind === 'CAPTURE' ? 1 : t.kind === 'REFUND' || t.kind === 'CHANGE' ? -1 : 0;
    if (!sign) continue;
    const g = t.gateway || 'manual';
    payments[g] = r2((payments[g] ?? 0) + sign * amt(t.amountSet));
  }
  return {
    order_id: tail(o.id), name: o.name, placed_at: o.createdAt, cancelled: !!o.cancelledAt, net: r2(net),
    discounts: r2(amt(o.totalDiscountsSet)), payments, synced_at: stamp,
    // deno-lint-ignore no-explicit-any
    lines: (o.lineItems?.nodes ?? []).filter((l: any) => l.currentQuantity > 0).map((l: any) => ({
      variant_id: l.variant ? tail(l.variant.id) : null, title: l.title, variant_title: l.variantTitle || null,
      qty: l.currentQuantity, cost: Number(l.variant?.inventoryItem?.unitCost?.amount ?? 0) || 0,
    })),
  };
}
const day = (iso: string, add: number) => new Date(new Date(iso + 'T12:00:00Z').getTime() + add * 86400_000).toISOString().slice(0, 10);

// deno-lint-ignore no-explicit-any
async function syncSales(db: any, eventId: string) {
  const { data: ev, error } = await db.from('hq_events').select('id, starts_on, ends_on').eq('id', eventId).maybeSingle();
  if (error) throw error;
  if (!ev) throw new Error('event_not_found');
  const stamp = new Date().toISOString();
  // a few days around the event too, so a sale typed in late can be found and moved in
  const from = day(ev.starts_on, -3), to = day(ev.ends_on, 8);
  if (from > stamp.slice(0, 10)) return { orders: 0, future: true };
  const start = `${from}T00:00:00Z`, end = `${to}T00:00:00Z`;
  const old = Date.now() - new Date(start).getTime() > 60 * 86400_000;
  const partial = old && !(await scopes()).includes('read_all_orders');   // Shopify then hides orders older than 60 days
  const q = `source_name:pos created_at:>='${start}' created_at:<'${end}'`;
  const seen: string[] = [];
  let after: string | null = null, complete = false;
  for (let page = 0; page < 100; page++) {
    const d = await gql(ORDERS, { q, after });
    // deno-lint-ignore no-explicit-any
    const rows = d.orders.nodes.filter((o: any) => !o.test && o.sourceName === 'pos').map((o: any) => orderRow(o, stamp));
    if (rows.length) {
      const { error: e } = await db.from('hq_pos_orders').upsert(rows, { onConflict: 'order_id' });   // event_id and pinned are left as they are
      if (e) throw e;
      seen.push(...rows.map((r: { order_id: string }) => r.order_id));
    }
    if (!d.orders.pageInfo.hasNextPage) { complete = true; break; }
    after = d.orders.pageInfo.endCursor;
  }
  if (complete && !partial) {
    // orders deleted in Shopify disappear here too
    const { error: e } = await db.from('hq_pos_orders').delete().gte('placed_at', start).lt('placed_at', end).lt('synced_at', stamp);
    if (e) throw e;
  }
  await db.from('hq_events').update({ sales_synced_at: stamp }).eq('id', ev.id);
  return { orders: seen.length, complete, partial };
}

// ───────── barcodes ─────────
const code8 = () => String(10_000_000 + crypto.getRandomValues(new Uint32Array(1))[0] % 90_000_000);
async function isFree(code: string) {
  // the search can match loosely, so any hit at all means "pick another one"
  const d = await gql('query($q: String!) { productVariants(first: 1, query: $q) { nodes { id } } }', { q: `barcode:${code}` });
  return !d.productVariants.nodes.length;
}
// deno-lint-ignore no-explicit-any
async function makeBarcodes(db: any, ids: string[]) {
  if (!(await scopes()).includes('write_products')) throw new Error('needs_write_products');
  const made: Record<string, string> = {}, kept: Record<string, string> = {}, failed: string[] = [];
  const d = await gql('query($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id barcode product { id } } } }', { ids: ids.map((i) => `gid://shopify/ProductVariant/${i}`) });
  const byProduct = new Map<string, { id: string; barcode: string }[]>();
  const used = new Set<string>();
  const found = new Set<string>();
  for (const v of d.nodes ?? []) {
    if (!v?.id) continue;
    found.add(tail(v.id));
    if (v.barcode) { kept[tail(v.id)] = v.barcode; continue; }
    let code = '';
    for (let i = 0; i < 6 && !code; i++) { const c = code8(); if (!used.has(c) && await isFree(c)) code = c; }
    if (!code) { failed.push(tail(v.id)); continue; }
    used.add(code);
    const list = byProduct.get(v.product.id) ?? [];
    list.push({ id: v.id, barcode: code });
    byProduct.set(v.product.id, list);
  }
  failed.push(...ids.filter((i) => !found.has(i)));
  for (const [productId, variants] of byProduct) {
    try {
      const r = await gql(`mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id barcode } userErrors { field message } }
      }`, { productId, variants });
      const res = r.productVariantsBulkUpdate;
      if (res.userErrors?.length) throw new Error(res.userErrors[0].message);
      for (const v of res.productVariants ?? []) made[tail(v.id)] = v.barcode;
    } catch (e) {
      console.error('barcode save', productId, String(e));
      failed.push(...variants.map((v) => tail(v.id)));
    }
  }
  // show the codes in the hub right away, without waiting for the next catalog sync
  const all = { ...kept, ...made };
  const pids = [...new Set((d.nodes ?? []).filter((v: { id?: string }) => v?.id).map((v: { product: { id: string } }) => tail(v.product.id)))];
  if (pids.length) {
    const { data: rows } = await db.from('hq_products').select('id, variants').in('id', pids);
    for (const p of rows ?? []) {
      const variants = (p.variants ?? []).map((v: { id: string }) => all[v.id] ? { ...v, barcode: all[v.id] } : v);
      await db.from('hq_products').update({ variants }).eq('id', p.id);
    }
  }
  return { made, kept, failed };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  const secret = req.headers.get('x-sync-secret');
  let allowed = false;
  if (secret) {
    const { data } = await db.from('hq_private').select('value').eq('key', 'fin_shopify_secret').maybeSingle();
    allowed = !!data?.value && data.value === secret;
  } else if (req.headers.get('Authorization')) {
    const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization')! } } });
    const { data } = await user.rpc('hq_events_ok');
    allowed = data === true;
  }
  if (!allowed) return json({ error: 'not_allowed' }, 403);

  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === 'check') {
      const s = await scopes();
      return json({ write_products: s.includes('write_products'), read_all_orders: s.includes('read_all_orders'), read_orders: s.includes('read_orders') });
    }
    if (body.action === 'sales') {
      if (!/^[0-9a-f-]{36}$/.test(String(body.event_id))) return json({ error: 'event_id' }, 400);
      return json(await syncSales(db, body.event_id));
    }
    if (body.action === 'barcodes') {
      const ids = [...new Set((Array.isArray(body.variant_ids) ? body.variant_ids : []).map(String).filter((x: string) => /^\d+$/.test(x)))] as string[];
      if (!ids.length || ids.length > 100) return json({ error: 'variant_ids: 1 to 100' }, 400);
      return json(await makeBarcodes(db, ids));
    }
    return json({ error: 'unknown action' }, 400);
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 300);
    console.error('events-shopify', body.action, msg);
    // 200 with an error field: the hub shows a specific message for the known ones
    return json({ error: msg });
  }
});
