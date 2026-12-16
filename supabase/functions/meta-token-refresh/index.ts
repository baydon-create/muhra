// Keeps the Meta creator-search token alive. Called by pg_cron (public.meta_token_refresh_kick).
// Only callers with the x-refresh-secret header (stored in hq_private) are accepted.
//
// POST { action: 'status' }   -> checks the stored token (daily), never exchanges it
// POST { action: 'refresh' }  -> exchanges it for a fresh 60-day long-lived token and stores it (weekly)
// POST { action: 'probe' }    -> one small Creator Marketplace call to prove the token can search (no data saved)
//
// The META_CREATOR_TOKEN secret seeds public.meta_tokens. Whenever that secret changes (you paste a new token),
// the next run adopts it automatically; otherwise the refreshed token in the table is used.
// Secrets: META_APP_ID (default 1691723552672953), META_APP_SECRET (needed for refresh), META_GRAPH_VERSION.
// Alerts go to the admin's Telegram (hq_telegram member 'mohamed') when something needs attention.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const GRAPH = `https://graph.facebook.com/${Deno.env.get('META_GRAPH_VERSION') || 'v25.0'}`;
const APP_ID = Deno.env.get('META_APP_ID') || '1691723552672953';
const APP_SECRET = Deno.env.get('META_APP_SECRET') || '';
const NAME = 'creator';
const ALERT_MEMBER = 'mohamed';
const REQUIRED = ['instagram_creator_marketplace_discovery', 'instagram_basic', 'business_management', 'pages_show_list', 'pages_read_engagement'];
const DAY = 86400000;

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
const iso = (unix?: number) => (unix && unix > 0 ? new Date(unix * 1000).toISOString() : null);
const daysLeft = (t: string | null) => (t ? Math.floor((Date.parse(t) - Date.now()) / DAY) : null);
async function sha(s: string) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function priv(keys: string[]) {
  const { data } = await db.from('hq_private').select('key,value').in('key', keys);
  return Object.fromEntries((data || []).map((r: { key: string; value: string }) => [r.key, r.value]));
}

async function alert(text: string) {
  try {
    const p = await priv(['tg_bot_token']);
    const { data } = await db.from('hq_telegram').select('chat_id').eq('member_id', ALERT_MEMBER).maybeSingle();
    if (!p.tg_bot_token || !data?.chat_id) return;
    await fetch(`https://api.telegram.org/bot${p.tg_bot_token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: data.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    });
  } catch (e) { console.error('telegram alert failed', e); }
}

// deno-lint-ignore no-explicit-any
async function get(url: URL): Promise<any> {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error?.message || `Meta HTTP ${r.status}`);
  return j;
}
const g = (path: string, token: string, params: Record<string, string> = {}) => {
  const u = new URL(GRAPH + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('access_token', token);
  return get(u);
};

// Inspect a token. With the app secret we use the app token; without it a token can inspect itself.
async function debug(token: string) {
  const u = new URL(GRAPH + '/debug_token');
  u.searchParams.set('input_token', token);
  u.searchParams.set('access_token', APP_SECRET ? `${APP_ID}|${APP_SECRET}` : token);
  const d = (await get(u)).data || {};
  return {
    valid: !!d.is_valid,
    type: d.type as string | undefined,
    app_id: d.app_id as string | undefined,
    expires_at: d.expires_at === 0 ? null : iso(d.expires_at),
    never_expires: d.expires_at === 0,
    data_access_expires_at: iso(d.data_access_expires_at),
    scopes: (d.scopes || []) as string[],
    error: d.error?.message as string | undefined,
  };
}

async function exchange(token: string) {
  const u = new URL(GRAPH + '/oauth/access_token');
  u.searchParams.set('grant_type', 'fb_exchange_token');
  u.searchParams.set('client_id', APP_ID);
  u.searchParams.set('client_secret', APP_SECRET);
  u.searchParams.set('fb_exchange_token', token);
  const j = await get(u);
  if (!j.access_token) throw new Error('Meta returned no access_token');
  return j.access_token as string;
}

// Same lookup as ugc-discover-meta, then one tiny marketplace page. Returns counts only.
async function probe(token: string) {
  let ig = Deno.env.get('META_IG_USER_ID') || '';
  let igUsername: string | null = null;
  if (!ig) {
    const pages = await g('/me/accounts', token, { fields: 'name,instagram_business_account{id,username}', limit: '50' });
    // deno-lint-ignore no-explicit-any
    const hit = (pages.data || []).find((p: any) => p.instagram_business_account?.id);
    if (!hit) return { ok: false, step: 'instagram_account', error: 'No Instagram business account found on the Pages this token can see.' };
    ig = hit.instagram_business_account.id; igUsername = hit.instagram_business_account.username || null;
  }
  try {
    const r = await g(`/${ig}/creator_marketplace_creators`, token, { limit: '3', fields: 'username,country' });
    return { ok: true, ig_user_id: ig, ig_username: igUsername, creators_returned: (r.data || []).length, has_more: !!r.paging?.next };
  } catch (e) {
    return { ok: false, step: 'creator_marketplace', ig_user_id: ig, ig_username: igUsername, error: String((e as Error).message).slice(0, 300) };
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const p = await priv(['meta_refresh_secret']);
  if (!p.meta_refresh_secret || req.headers.get('x-refresh-secret') !== p.meta_refresh_secret) return json({ error: 'forbidden' }, 403);
  const body = await req.json().catch(() => ({}));
  const action = ['status', 'probe'].includes(body.action) ? body.action : 'refresh';

  const env = (Deno.env.get('META_CREATOR_TOKEN') || '').trim();
  const envHash = env ? await sha(env) : null;
  const { data: stored } = await db.from('meta_tokens').select('*').eq('name', NAME).maybeSingle();
  // A new secret value always wins over the table, so pasting a fresh token is all it takes.
  const seeded = !!env && (!stored || stored.seed_hash !== envHash);
  const current: string | null = seeded ? env : stored?.token ?? null;
  if (!current) {
    await alert('⚠️ <b>Meta token</b>: META_CREATOR_TOKEN is missing in Supabase secrets. Creator search is off.');
    return json({ ok: false, error: 'META_CREATOR_TOKEN secret is missing' }, 412);
  }
  if (action === 'probe') return json({ action, ...(await probe(current)) });

  const now = new Date().toISOString();
  try {
    let info = await debug(current);
    if (!info.valid) throw new Error(info.error || 'token is invalid or expired');
    if (info.app_id && info.app_id !== APP_ID) throw new Error(`token belongs to app ${info.app_id}, not CREATOR MARKETING HUB (${APP_ID})`);

    let token = current;
    let refreshed = false;
    let note: string | null = null;
    if (action === 'refresh') {
      if (!APP_SECRET) note = 'META_APP_SECRET is not set, so the token was checked but not refreshed.';
      else if (info.never_expires) note = 'Token never expires; no refresh needed.';
      else {
        token = await exchange(current);
        info = await debug(token);
        if (!info.valid) throw new Error('the refreshed token came back invalid');
        refreshed = true;
      }
    }

    const missing = REQUIRED.filter((s) => !info.scopes.includes(s));
    const { error } = await db.from('meta_tokens').upsert({
      name: NAME, token, expires_at: info.expires_at, data_access_expires_at: info.data_access_expires_at,
      scopes: info.scopes, checked_at: now, last_error: note,
      seed_hash: envHash ?? stored?.seed_hash ?? null,
      ...(refreshed || seeded ? { refreshed_at: now } : {}),
    }, { onConflict: 'name' });
    if (error) throw error;

    const left = daysLeft(info.expires_at);
    const dataLeft = daysLeft(info.data_access_expires_at);
    const warn: string[] = [];
    if (missing.length) warn.push(`missing permissions: ${missing.join(', ')}`);
    if (left != null && left <= 14) warn.push(`token expires in ${left} days`);
    if (dataLeft != null && dataLeft <= 14) warn.push(`Meta data access ends in ${dataLeft} days; generate a new token in Graph API Explorer`);
    if (action === 'refresh' && !APP_SECRET) warn.push(note!);
    if (warn.length) await alert(`⚠️ <b>Meta creator token</b>\n• ${warn.join('\n• ')}`);

    return json({ ok: true, action, seeded, refreshed, type: info.type, expires_at: info.expires_at, never_expires: info.never_expires,
      days_left: left, data_access_expires_at: info.data_access_expires_at, data_access_days_left: dataLeft, missing_scopes: missing, note });
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 400);
    if (stored) await db.from('meta_tokens').update({ last_error: msg, checked_at: now }).eq('name', NAME);
    await alert(`🚨 <b>Meta creator token ${action} failed</b>\n${msg.replace(/[<>&]/g, '')}\n\nGenerate a new token in Graph API Explorer (CREATOR MARKETING HUB) and paste it into the META_CREATOR_TOKEN secret. The next daily check picks it up automatically.`);
    return json({ ok: false, action, error: msg }, 502);
  }
});
