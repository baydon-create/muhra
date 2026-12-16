// UGC creator discovery through Meta's Creator Marketplace API (Creator Marketing Hub).
// Replaces the Apify keyword search: no per-search cost, and the creator's country comes from Meta
// instead of being guessed from the bio. Only creators who joined the marketplace are returned
// (public professional accounts, 18+, 1,000+ followers).
//
// Each creator is then read with Business Discovery (followers, bio, last 12 posts) and stored in
// public.ugc_discover exactly like the Apify results, so the dashboard filters work on both.
//
// POST { action: 'search', query?, limit?, countries?: string[], email?: bool, verified?: bool, language?: string }
//   -> { status: 'done', id, found, note? }
//
// Token: public.meta_tokens (name 'creator'), kept fresh weekly by the meta-token-refresh function.
//   Falls back to the META_CREATOR_TOKEN secret, then META_PAGE_TOKEN.
//   Needs instagram_creator_marketplace_discovery, instagram_basic, business_management, pages_show_list, pages_read_engagement.
// Secrets:
//   META_IG_USER_ID     optional: Muhra's Instagram business account id (looked up from the token if missing)
//   META_GRAPH_VERSION  optional, default v25.0
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const GRAPH = `https://graph.facebook.com/${Deno.env.get('META_GRAPH_VERSION') || 'v25.0'}`;
// Meta's field list has grown over time; ask for the rich set first and step down if a field is rejected.
const FIELD_SETS = [
  'username,biography,country,gender,age_bucket,is_account_verified,email,portfolio_url',
  'username,biography,country',
  'username',
];
const BD_FIELDS = 'username,name,biography,website,followers_count,follows_count,media_count,profile_picture_url,' +
  'media.limit(12){caption,like_count,comments_count,timestamp,media_type,media_product_type,permalink,media_url,thumbnail_url}';

const AR_RE = /[؀-ۿ]/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?20[\s-]?|0)1[0125][\s-]?\d{3,4}[\s-]?\d{4}/;
const SPONSOR_RE = /#(?:ad|ads|sponsored|partner|partnership|paidpartnership|collab|gifted|pr)(?![\w])|\b(?:sponsored|in collaboration with|collab with|use (?:my )?code|discount code|promo code)\b|إعلان|اعلان|برعاية|بالتعاون مع|كود خصم|كود الخصم|استخدمي كود|استخدم كود/i;

// deno-lint-ignore no-explicit-any
type Any = any;
class GraphError extends Error { code: number; sub?: number; constructor(m: string, code: number, sub?: number) { super(m); this.code = code; this.sub = sub; } }

const num = (v: unknown) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round = (v: number | null, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const handle = (s: unknown) => String(s || '').trim().replace(/^@/, '').toLowerCase();

async function graph(pathOrUrl: string, token: string, params: Record<string, string> = {}) {
  const u = new URL(pathOrUrl.startsWith('http') ? pathOrUrl : GRAPH + pathOrUrl);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (!u.searchParams.has('access_token')) u.searchParams.set('access_token', token);
  const r = await fetch(u);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    throw new GraphError(e.error_user_msg || e.message || `Meta ${r.status}`, Number(e.code) || r.status, e.error_subcode);
  }
  return j;
}

// Muhra's Instagram business account: from the secret, else from the Page the token belongs to.
async function igUserId(token: string) {
  const fixed = Deno.env.get('META_IG_USER_ID');
  if (fixed) return fixed;
  try {
    const me = await graph('/me', token, { fields: 'instagram_business_account' });
    if (me.instagram_business_account?.id) return me.instagram_business_account.id as string;
  } catch { /* user token: try its Pages */ }
  const pages = await graph('/me/accounts', token, { fields: 'instagram_business_account', limit: '50' });
  const hit = (pages.data || []).find((p: Any) => p.instagram_business_account?.id);
  if (!hit) throw new GraphError('No Instagram business account is linked to this Meta token. Set META_IG_USER_ID.', 0);
  return hit.instagram_business_account.id as string;
}

const fieldError = (e: unknown) => e instanceof GraphError && e.code === 100 && /field|nonexisting/i.test(e.message);
const paramError = (e: unknown, p: string) => e instanceof GraphError && e.code === 100 && e.message.toLowerCase().includes(p);

// One page of marketplace creators, stepping down the field list if Meta rejects a field.
async function marketplacePage(ig: string, token: string, params: Record<string, string>, fieldSet: { i: number }) {
  for (;;) {
    try { return await graph(`/${ig}/creator_marketplace_creators`, token, { ...params, fields: FIELD_SETS[fieldSet.i] }); }
    catch (e) { if (fieldError(e) && fieldSet.i < FIELD_SETS.length - 1) { fieldSet.i++; continue; } throw e; }
  }
}

async function searchMarketplace(ig: string, token: string, body: Any) {
  const limit = Math.max(5, Math.min(100, Math.round(Number(body.limit) || 30)));
  const params: Record<string, string> = { limit: String(Math.min(limit, 50)) };
  const query = String(body.query || '').trim().slice(0, 80);
  const countries = (Array.isArray(body.countries) ? body.countries : []).map((c: unknown) => String(c).toUpperCase()).filter((c: string) => /^[A-Z]{2}$/.test(c));
  if (query) params.query = query;
  if (countries.length) params.creator_countries = JSON.stringify(countries);
  if (body.email) params.has_public_contact_email = 'true';
  if (body.verified) params.verified_account = 'true';
  if (body.language && /^[a-z]{2}$/i.test(body.language)) params.creator_language = JSON.stringify([String(body.language).toLowerCase()]);

  const notes: string[] = [];
  const fieldSet = { i: 0 };
  let page: Any;
  // Drop any optional filter Meta does not accept for this account, and say so instead of failing.
  for (;;) {
    try { page = await marketplacePage(ig, token, params, fieldSet); break; }
    catch (e) {
      const bad = ['query', 'has_public_contact_email', 'verified_account', 'creator_language'].find((p) => params[p] && paramError(e, p));
      if (!bad) throw e;
      delete params[bad];
      notes.push(bad === 'query' ? 'Meta did not accept keywords, so results are filtered by country and options only.' : `Meta ignored the “${bad.replace(/_/g, ' ')}” filter.`);
    }
  }
  const out: Any[] = [...(page.data || [])];
  while (out.length < limit && page.paging?.next) {
    page = await graph(page.paging.next, token);
    out.push(...(page.data || []));
  }
  return { creators: out.slice(0, limit), notes, query };
}

// Business Discovery gives the numbers the marketplace list leaves out (followers, recent posts).
async function profile(ig: string, token: string, username: string) {
  try {
    const r = await graph(`/${ig}`, token, { fields: `business_discovery.username(${username}){${BD_FIELDS}}` });
    return r.business_discovery || null;
  } catch { return null; }
}

async function pool<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>) {
  const out: R[] = new Array(xs.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => { while (i < xs.length) { const k = i++; out[k] = await fn(xs[k]); } }));
  return out;
}

function toRow(c: Any, bd: Any) {
  const username = handle(c.username || bd?.username);
  if (!/^[a-z0-9._]{1,30}$/.test(username)) return null;
  const bio = String(bd?.biography ?? c.biography ?? '');
  const followers = num(bd?.followers_count);
  const posts = ((bd?.media?.data || []) as Any[]).slice(0, 12).map((x) => {
    const video = x.media_type === 'VIDEO' || x.media_product_type === 'REELS';
    return {
      url: x.permalink || null, thumb: x.thumbnail_url || x.media_url || null, video,
      likes: num(x.like_count), comments: num(x.comments_count), views: null,
      ts: x.timestamp || null, caption: String(x.caption || '').slice(0, 300), location: null,
    };
  });
  const fers: number[] = [];
  for (const x of posts) if (x.likes != null && followers) fers.push((x.likes + (x.comments || 0)) / followers * 100);
  const liked = posts.filter((x) => x.likes != null);
  const caps = posts.map((x) => x.caption).filter((t) => t.trim());
  const times = posts.map((x) => Date.parse(String(x.ts))).filter((t) => !isNaN(t));
  const meta: Any = { ...c }; delete meta.username; delete meta.biography; delete meta.id;
  return {
    username,
    full_name: bd?.name ?? null,
    biography: bio || null,
    followers,
    follows: num(bd?.follows_count),
    posts_count: num(bd?.media_count),
    is_business: true, // only professional accounts are in the marketplace
    category: null,
    verified: typeof c.is_account_verified === 'boolean' ? c.is_account_verified : null,
    private: false,
    external_url: bd?.website ?? c.portfolio_url ?? null,
    profile_pic_url: bd?.profile_picture_url ?? null,
    email: (c.email || (bio.match(EMAIL_RE) || [])[0]) ?? null,
    phone: (bio.match(PHONE_RE) || [])[0] ?? null,
    er: null, // Business Discovery does not expose views
    fer: round(fers.length ? fers.reduce((a, b) => a + b, 0) / fers.length : null, 3),
    median_views: null,
    avg_likes: round(liked.length ? liked.reduce((a, x) => a + x.likes!, 0) / liked.length : null, 1),
    avg_comments: round(liked.length ? liked.reduce((a, x) => a + (x.comments || 0), 0) / liked.length : null, 1),
    last_post_at: times.length ? new Date(Math.max(...times)).toISOString() : null,
    video_share: round(posts.length ? posts.filter((x) => x.video).length / posts.length : null),
    ar_share: round(caps.length ? caps.filter((t) => AR_RE.test(t)).length / caps.length : null),
    sponsored_posts: posts.filter((x) => SPONSOR_RE.test(x.caption)).length,
    recent_posts: posts,
    meta_country: typeof c.country === 'string' ? c.country.toUpperCase() : null,
    meta: Object.keys(meta).length ? meta : null,
    in_marketplace: true,
  };
}

function friendly(e: unknown) {
  if (!(e instanceof GraphError)) return String((e as Error)?.message || e);
  if (e.code === 190) return 'The Meta token has expired or was revoked. Generate a new one in Graph API Explorer and paste it into the META_CREATOR_TOKEN secret; it is picked up automatically.';
  if ([10, 200, 3].includes(e.code) || /permission/i.test(e.message))
    return `Meta refused the search: ${e.message} The app needs the instagram_creator_marketplace_discovery permission (App Review, Advanced Access).`;
  if ([4, 17, 32, 613].includes(e.code)) return 'Meta rate limit reached. Try again in an hour.';
  return `Meta: ${e.message}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: isAdmin } = await user.rpc('ci_is_admin');
  if (!isAdmin) return json({ error: 'Only dashboard admins can search creators.' }, 403);
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  // The auto-refreshed token wins; a secret holding a newer token than the table is adopted on the next refresh run.
  const { data: tk } = await db.from('meta_tokens').select('token').eq('name', 'creator').maybeSingle();
  const token = tk?.token || Deno.env.get('META_CREATOR_TOKEN') || Deno.env.get('META_PAGE_TOKEN');
  if (!token) return json({ error: 'Meta creator search is not connected yet: add the META_CREATOR_TOKEN secret in Supabase.', code: 'no_meta' }, 412);
  let body: Any = {};
  try { body = await req.json(); } catch { /* empty */ }
  if (body.action !== 'search') return json({ error: 'Unknown action.' }, 400);

  const { data: me } = await user.auth.getUser();
  const countries = Array.isArray(body.countries) ? body.countries : [];
  const label = [String(body.query || '').trim() || 'all', countries.length ? `(${countries.join(',')})` : ''].filter(Boolean).join(' ').slice(0, 80);
  const requested = Math.max(5, Math.min(100, Math.round(Number(body.limit) || 30)));
  try {
    const ig = await igUserId(token);
    const { creators, notes } = await searchMarketplace(ig, token, body);
    const profiles = await pool(creators, 6, (c: Any) => profile(ig, token, handle(c.username)));
    const rows = creators.map((c, i) => toRow(c, profiles[i])).filter((r): r is NonNullable<ReturnType<typeof toRow>> => !!r);
    const tag = `meta:${label}`;
    if (rows.length) {
      const { data: old } = await db.from('ugc_discover').select('username,found_by').in('username', rows.map((r) => r.username));
      const prev = new Map((old || []).map((o: Any) => [o.username, o.found_by || []]));
      const out = rows.map((r) => ({ ...r, found_by: [...new Set([...(prev.get(r.username) || []), tag])].slice(-20), updated_at: new Date().toISOString() }));
      const { error } = await db.from('ugc_discover').upsert(out, { onConflict: 'username' });
      if (error) throw error;
    }
    const { data: s } = await db.from('ugc_searches').insert({ query: label, kind: 'meta', requested, found: rows.length, status: 'done', user_id: me.user?.id, finished_at: new Date().toISOString(), error: notes.join(' ') || null }).select('id').single();
    return json({ status: 'done', id: s?.id, found: rows.length, tag, note: notes.join(' ') || null });
  } catch (e) {
    const msg = friendly(e);
    await db.from('ugc_searches').insert({ query: label, kind: 'meta', requested, status: 'failed', error: msg.slice(0, 500), user_id: me.user?.id, finished_at: new Date().toISOString() });
    return json({ error: msg }, 502);
  }
});
