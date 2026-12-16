// Instagram reels -> TikTok auto-sync via Zernio. Called every 5 min by pg_cron (job ig-tiktok-sync).
// Only callers with the x-sync-secret header (hq_private.ig_sync_secret) are accepted.
// Reads @muhra.egy reels with the stored Meta token (meta_tokens name='creator', reuse approved by owner 12 Dec 2026).
// Zernio API key: env ZERNIO_API_KEY, else hq_private.zernio_api_key.
// New reel -> copy video into Zernio storage -> publish now on TikTok -> Telegram alert. One row per reel in ig_tiktok_sync.
// POST { action: 'run' | 'seed' | 'check' | 'test' }  (test = full pipeline on the latest reel as a Zernio DRAFT, then deletes it)
import { createClient } from 'jsr:@supabase/supabase-js@2';

const GRAPH = 'https://graph.facebook.com/v25.0';
const IG_USER = '17841434118316880';
const TT_ACCOUNT = '6b1c7d719d478bc0f94a7a15';
const TT_PROFILE_URL = 'https://www.tiktok.com/@muhra.egy';
const Z_PROFILE = '6b1c7c59470fc39b1c471385';
const ZAPI = 'https://api.zernio.com/v2';
const SUFFIX = '\n\nShop now at muhrastore.com\n\n#Muhra #MuhraStore #ModestFashion #HijabFashion #EgyptFashion';
const MAX_ATTEMPTS = 3;
const ALERT_MEMBER = 'mohamed';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[<>&]/g, '');

async function priv(keys: string[]) {
  const { data } = await db.from('hq_private').select('key,value').in('key', keys);
  return Object.fromEntries((data || []).map((r: { key: string; value: string }) => [r.key, r.value]));
}

async function alert(text: string) {
  try {
    const p = await priv(['tg_bot_token']);
    const { data } = await db.from('hq_telegram').select('chat_id').eq('member_id', ALERT_MEMBER).maybeSingle();
    if (!p.tg_bot_token || !data?.chat_id) return false;
    const r = await fetch(`https://api.telegram.org/bot${p.tg_bot_token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: data.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true }),
    });
    return r.ok;
  } catch (e) { console.error('telegram alert failed', e); return false; }
}

// deno-lint-ignore no-explicit-any
async function graph(path: string, token: string, params: Record<string, string>): Promise<any> {
  const u = new URL(GRAPH + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('access_token', token);
  const r = await fetch(u);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('Instagram: ' + (j.error?.message || `HTTP ${r.status}`));
  return j;
}

let ZKEY: string | null = null;
async function zkey() {
  if (ZKEY) return ZKEY;
  ZKEY = Deno.env.get('ZERNIO_API_KEY') || (await priv(['zernio_api_key'])).zernio_api_key || '';
  return ZKEY;
}

// deno-lint-ignore no-explicit-any
async function z(method: string, path: string, body?: unknown): Promise<any> {
  const key = await zkey();
  if (!key) throw new Error('Zernio API key is missing');
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (method === 'POST') headers['Idempotency-Key'] = crypto.randomUUID();
  const r = await fetch(ZAPI + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  // deno-lint-ignore no-explicit-any
  let j: any = {}; try { j = JSON.parse(t); } catch { j = { raw: t.slice(0, 200) }; }
  if (!r.ok) throw new Error(`Zernio ${method} ${path}: ${j.message || j.error || r.status}`);
  return j;
}

// Download the reel and store it in Zernio.
async function copyToZernio(mediaUrl: string, name: string) {
  const v = await fetch(mediaUrl);
  if (!v.ok) throw new Error('video download failed: HTTP ' + v.status);
  const bytes = new Uint8Array(await v.arrayBuffer());
  const up = await z('POST', '/media/uploads', { filename: name, contentType: 'video/mp4' });
  const put = await fetch(up.uploadUrl, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'video/mp4' } });
  await put.text();
  if (!put.ok) throw new Error('upload to Zernio storage failed: HTTP ' + put.status);
  const done = await z('POST', `/media/uploads/${up.id}/complete`);
  return { url: (done.url || up.url) as string, bytes: bytes.length };
}

// deno-lint-ignore no-explicit-any
async function update(id: string, fields: Record<string, any>) {
  await db.from('ig_tiktok_sync').update({ ...fields, updated_at: new Date().toISOString() }).eq('ig_media_id', id);
}

// deno-lint-ignore no-explicit-any
async function publish(row: any, token: string) {
  const attempts = (row.attempts || 0) + 1;
  await update(row.ig_media_id, { attempts });
  try {
    const m = await graph(`/${row.ig_media_id}`, token, { fields: 'media_url,caption,permalink' });
    if (!m.media_url) {
      await update(row.ig_media_id, { status: 'failed', attempts: MAX_ATTEMPTS, error: 'Instagram gives no video file for this reel (usually licensed music).' });
      await alert(`❌ <b>Reel not posted to TikTok</b>\nInstagram does not provide the video file for this reel (usually because of licensed music). Post it to TikTok by hand if you want it there.\n${m.permalink || row.permalink || ''}`);
      return { id: row.ig_media_id, ok: false, reason: 'no media_url' };
    }
    const media = await copyToZernio(m.media_url, `ig-${row.ig_media_id}.mp4`);
    const caption = (m.caption ?? row.caption ?? '').trim();
    const content = (caption + SUFFIX).trim().slice(0, 2200);
    const post = await z('POST', '/posts', {
      content,
      platforms: [{ platform: 'tiktok', accountId: TT_ACCOUNT }],
      mediaItems: [{ type: 'video', url: media.url }],
      publishNow: true,
    });
    const postId = post.id || post.post?.id || post.data?.id || null;
    await update(row.ig_media_id, { status: 'queued', zernio_post_id: postId, error: null, caption });
    return { id: row.ig_media_id, ok: true, postId };
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 400);
    await update(row.ig_media_id, { status: 'failed', error: msg });
    if (attempts >= MAX_ATTEMPTS) await alert(`❌ <b>Reel not posted to TikTok</b> after ${attempts} tries\n${esc(msg)}\n${row.permalink || ''}`);
    return { id: row.ig_media_id, ok: false, error: msg };
  }
}

// Follow posts Zernio is still publishing, and report the final result.
// deno-lint-ignore no-explicit-any
async function follow(row: any) {
  if (!row.zernio_post_id) return { id: row.ig_media_id, state: 'no post id' };
  try {
    const p = await z('GET', `/posts/${row.zernio_post_id}`);
    // deno-lint-ignore no-explicit-any
    const tt = (p.platforms || []).find((x: any) => x.platform === 'tiktok') || {};
    const st = String(tt.status || p.status || '').toLowerCase();
    const url = tt.platformPostUrl || tt.postUrl || TT_PROFILE_URL;
    if (st === 'published') {
      await update(row.ig_media_id, { status: 'posted', tiktok_url: url, error: null });
      const sent = await alert(`✅ <b>Posted on TikTok</b>\n${esc((row.caption || '').split('\n')[0].slice(0, 120))}\nTikTok: ${url}\nInstagram: ${row.permalink || ''}`);
      return { id: row.ig_media_id, state: 'posted', telegram: sent };
    } else if (st === 'failed') {
      const msg = String(tt.error || tt.errorMessage || p.error || 'TikTok rejected the post').slice(0, 300);
      const attempts = (row.attempts || 0);
      await update(row.ig_media_id, { status: 'failed', error: msg });
      if (attempts >= MAX_ATTEMPTS) await alert(`❌ <b>TikTok rejected the reel</b>\n${esc(msg)}\n${row.permalink || ''}`);
      return { id: row.ig_media_id, state: 'failed', error: msg };
    }
    return { id: row.ig_media_id, state: st || 'publishing' };
  } catch (e) { console.error('follow failed', e); return { id: row.ig_media_id, state: 'follow error' }; }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const p = await priv(['ig_sync_secret']);
  if (!p.ig_sync_secret || req.headers.get('x-sync-secret') !== p.ig_sync_secret) return json({ error: 'forbidden' }, 403);
  const body = await req.json().catch(() => ({}));
  const action = ['seed', 'check', 'test'].includes(body.action) ? body.action : 'run';

  const { data: tok } = await db.from('meta_tokens').select('token').eq('name', 'creator').maybeSingle();
  if (!tok?.token) return json({ ok: false, error: 'Meta token missing' }, 412);

  try {
    const list = await graph(`/${IG_USER}/media`, tok.token, { fields: 'id,caption,media_product_type,permalink,timestamp', limit: '25' });
    // deno-lint-ignore no-explicit-any
    const reels = (list.data || []).filter((m: any) => m.media_product_type === 'REELS');

    if (action === 'check') {
      const acc = await z('GET', '/accounts');
      // deno-lint-ignore no-explicit-any
      const tt = (acc.data || []).find((a: any) => a.id === TT_ACCOUNT);
      return json({ ok: true, instagram_reels_seen: reels.length, latest_reel: reels[0]?.permalink, zernio_tiktok: tt ? { status: tt.status, needsReconnection: tt.needsReconnection } : 'not found' });
    }

    if (action === 'test') {
      const r = reels[0];
      const m = await graph(`/${r.id}`, tok.token, { fields: 'media_url,caption' });
      if (!m.media_url) return json({ ok: false, step: 'media_url', error: 'no media_url on latest reel' });
      const media = await copyToZernio(m.media_url, `sync-test-${r.id}.mp4`);
      const draft = await z('POST', '/posts', { profileId: Z_PROFILE, isDraft: true, content: ('SYNC TEST - auto deleted\n' + (m.caption || '') + SUFFIX).slice(0, 2200), mediaItems: [{ type: 'video', url: media.url }] });
      const draftId = draft.id || draft.post?.id || draft.data?.id;
      const check = await z('GET', `/posts/${draftId}`);
      await z('DELETE', `/posts/${draftId}`);
      return json({ ok: true, reel: r.permalink, bytes: media.bytes, zernio_media: check.mediaItems?.[0]?.url, draft_status: check.status, draft_deleted: true });
    }

    const { count } = await db.from('ig_tiktok_sync').select('ig_media_id', { count: 'exact', head: true });
    // deno-lint-ignore no-explicit-any
    const rows = (status: string) => reels.map((m: any) => ({ ig_media_id: m.id, permalink: m.permalink, caption: m.caption || '', ig_timestamp: m.timestamp, status }));
    if (action === 'seed' || !count) {
      await db.from('ig_tiktok_sync').upsert(rows('seeded'), { onConflict: 'ig_media_id', ignoreDuplicates: true });
      return json({ ok: true, action: 'seed', seeded: reels.length });
    }

    await db.from('ig_tiktok_sync').upsert(rows('pending'), { onConflict: 'ig_media_id', ignoreDuplicates: true });

    const { data: queued } = await db.from('ig_tiktok_sync').select('*').eq('status', 'queued').limit(10);
    const followed = [];
    for (const r of queued || []) followed.push(await follow(r));

    const { data: todo } = await db.from('ig_tiktok_sync').select('*').in('status', ['pending', 'failed']).lt('attempts', MAX_ATTEMPTS).order('ig_timestamp', { ascending: true }).limit(3);
    const results = [];
    for (const r of todo || []) results.push(await publish(r, tok.token));
    return json({ ok: true, action, reels_seen: reels.length, followed, processed: results });
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 400);
    console.error(msg);
    return json({ ok: false, error: msg }, 502);
  }
});
