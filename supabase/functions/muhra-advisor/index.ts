// ============================================================
// MUHRA AI SHOPPING ADVISOR — backend (Supabase Edge Function)
// Zero-cost stack: Supabase free tier + Google Gemini free tier (+ Groq free backup).
// Store data comes live from the theme feed:
//   /collections/all?view=advisor-data&page=N
// ============================================================

import postgres from "npm:postgres@3.4.4";

const STORE_URL = (Deno.env.get("STORE_URL") ?? "https://www.muhrastore.com").replace(/\/$/, "");
const PREVIEW_THEME_ID = Deno.env.get("PREVIEW_THEME_ID") ?? "146100191283";
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const FORCED_MODEL = Deno.env.get("GEMINI_MODEL") ?? "";
const GROQ_KEY = Deno.env.get("GROQ_API_KEY") ?? "";
const GROQ_MODELS = (Deno.env.get("GROQ_MODELS") ?? "openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b").split(",").map((x) => x.trim()).filter(Boolean);
const CONTACT_EMAIL = Deno.env.get("CONTACT_EMAIL") ?? "muhrafashionstore@gmail.com";

const ALLOWED_HOSTS = ["muhrastore.com", "myshopify.com", "shopifypreview.com", "shopify.com"];
const CATALOG_TTL_MS = 10 * 60 * 1000;
const MAX_HISTORY = 20;
const MAX_MSG_CHARS = 600;
const RATE_LIMIT = { windowMs: 5 * 60 * 1000, max: 40 };
const REQUEST_BUDGET_MS = 40000;
const GEMINI_CALL_TIMEOUT_MS = 22000;

type Variant = {
  id: string; t: string; o: (string | null)[]; a: boolean; p: number; img: string | null;
  m: { bust: string | null; len: string | null; lf: string | null; lb: string | null; w: string | null; sh: string | null; sl: string | null };
};
type RawProduct = {
  h: string; t: string; ty: string; tg: string[]; col: string[]; pr: number; cmp: number; av: boolean; url: string;
  img: string | null; d: string; opts: string[]; fab: string[]; clr: string[]; neck: string[]; sleeve: string[];
  chart: string | null; model: { h: string | null; w: string | null; b: string | null; s: string | null }; out: string[]; v: Variant[];
};
type Product = RawProduct & { sizeIdx: number; colorIdx: number; search: string };
type Catalog = { products: Product[]; byHandle: Map<string, Product>; info: Record<string, string>; loadedAt: number };

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...extra } });

function corsHeaders(origin: string | null): Record<string, string> {
  let allow = "";
  if (origin) {
    try {
      const host = new URL(origin).hostname;
      if (ALLOWED_HOSTS.some((h) => host === h || host.endsWith("." + h))) allow = origin;
    } catch { /* ignore */ }
  }
  return {
    "Access-Control-Allow-Origin": allow || "https://www.muhrastore.com",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function decodeEntities(s: string): string {
  return (s || "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&ndash;|&mdash;/g, "-")
    .replace(/\s+/g, " ").trim();
}

function normAr(s: string): string {
  return (s || "").toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[إأآا]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
}

const AR_EN: Record<string, string> = {
  "قميص": "shirt", "قمصان": "shirt", "شيرت": "shirt", "فستان": "dress", "فساتين": "dress", "بنطلون": "trousers pants",
  "بنطلونات": "trousers pants", "جيبه": "skirt", "جيب": "skirt", "تنوره": "skirt", "بالطو": "coat", "كوت": "coat", "معطف": "coat",
  "جاكيت": "jacket", "جاكت": "jacket", "عبايه": "abaya", "عبايات": "abaya", "كورسيه": "corset", "بلوزه": "blouse", "بلوزات": "blouse",
  "فيست": "vest", "صديري": "vest", "طقم": "set", "سيت": "set", "كارديجان": "cardigan", "كيمونو": "kimono", "كاب": "cape",
  "طرحه": "scarf hijab", "حجاب": "hijab scarf", "اسود": "black", "ابيض": "white", "بني": "brown", "بيج": "beige", "كحلي": "navy",
  "ازرق": "blue", "اخضر": "green", "زيتي": "olive", "رمادي": "grey gray", "وردي": "pink rose", "روز": "rose pink", "احمر": "red",
  "اصفر": "yellow", "لبني": "baby blue", "كتان": "linen", "قطن": "cotton", "صوف": "wool", "شيفون": "chiffon", "ساتان": "satin",
  "حرير": "silk", "جينز": "denim jeans", "رسمي": "formal", "فورمال": "formal", "كاجوال": "casual", "شغل": "office work",
  "مكتب": "office", "شتوي": "winter wool coat", "شتا": "winter", "صيفي": "summer linen cotton", "سواريه": "evening formal",
};

function tokens(s: string): string[] {
  const out: string[] = [];
  for (const t of normAr(s).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 1)) {
    out.push(t);
    const en = AR_EN[t] ?? AR_EN[t.replace(/^ال/, "")];
    if (en) out.push(...en.split(" "));
  }
  return out;
}

function num(s: string | null | undefined): number | null {
  if (s == null) return null;
  const m = String(s).replace(",", ".").match(/\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

// Weight ranges like "up to 50-70" or "50 - 70 kg": the upper bound is what the size fits up to.
function maxNum(s: string | null | undefined): number | null {
  if (s == null) return null;
  const all = String(s).replace(/,/g, ".").match(/\d+(\.\d+)?/g);
  return all ? Math.max(...all.map(Number)) : null;
}

const money = (cents: number) => Math.round(cents / 100);

const sql = postgres(Deno.env.get("SUPABASE_DB_URL") ?? "", { max: 3, prepare: false, idle_timeout: 20, connect_timeout: 10 });

let catalogCache: Catalog | null = null;
let catalogLoading: Promise<Catalog> | null = null;
let feedDebug: Record<string, unknown> = {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type DbResp = { id: string; status_code: number | null; content: string | null; headers: any; error_msg: string | null };

async function dbGet(reqs: { url: string; headers: Record<string, string> }[], timeoutMs = 25000): Promise<DbResp[]> {
  const ids: string[] = [];
  for (const q of reqs) {
    const [row] = await sql`select net.http_get(url := ${q.url}, headers := ${sql.json(q.headers)}::jsonb, timeout_milliseconds := 20000)::text as id`;
    ids.push(row.id);
  }
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await sleep(600);
    const rows = await sql<DbResp[]>`select id::text as id, status_code, content, headers, error_msg from net._http_response where id = any(${ids}::bigint[])`;
    if (rows.length === ids.length) {
      const by = new Map(rows.map((r) => [r.id, r]));
      return ids.map((id) => by.get(id)!);
    }
  }
  throw new Error("store fetch timed out");
}

function feedUrl(page: number) {
  return `${STORE_URL}/collections/all?view=advisor-data&page=${page}`;
}

async function fetchPagesViaDb(knownPages: number | null): Promise<any[]> {
  const headers: Record<string, string> = { "User-Agent": "MuhraAdvisor/1.0" };
  const [live] = await dbGet([{ url: feedUrl(1), headers }]);
  const liveOk = live?.status_code === 200 && (live.content || "").trimStart().startsWith("{");
  feedDebug = { source: liveOk ? "live" : "preview" };
  if (!liveOk && PREVIEW_THEME_ID) {
    const [pre] = await dbGet([{ url: `${feedUrl(1)}&preview_theme_id=${PREVIEW_THEME_ID}`, headers }]);
    const ck = pre?.headers?.["set-cookie"] || pre?.headers?.["Set-Cookie"];
    feedDebug = { source: "preview", preview_status: pre?.status_code, cookie: !!ck };
    if (ck) headers["Cookie"] = String(ck).split(";")[0];
  }
  const parse = (r: DbResp, page: number) => {
    const text = r?.content || "";
    if (r?.status_code !== 200) throw new Error(`feed page ${page}: HTTP ${r?.status_code} ${r?.error_msg || ""}`);
    if (!text.trimStart().startsWith("{")) throw new Error(`feed page ${page}: data template not found on this theme`);
    return JSON.parse(text);
  };
  const [r1] = liveOk ? [live] : await dbGet([{ url: feedUrl(1), headers }]);
  const first = parse(r1, 1);
  const pages = Math.min(Number(first.pages) || knownPages || 1, 20);
  const rest = pages > 1 ? await dbGet(Array.from({ length: pages - 1 }, (_, i) => ({ url: feedUrl(i + 2), headers }))) : [];
  const all = [first, ...rest.map((r, i) => parse(r, i + 2))];
  for (let i = 0; i < all.length; i++) {
    await sql`insert into public.advisor_feed (page, body, fetched_at) values (${i + 1}, ${sql.json(all[i])}::jsonb, now())
              on conflict (page) do update set body = excluded.body, fetched_at = now()`;
  }
  await sql`delete from public.advisor_feed where page > ${all.length}`;
  return all;
}

async function readCachedPages(): Promise<{ pages: any[]; age: number } | null> {
  const rows = await sql`select page, body, extract(epoch from (now() - fetched_at))::int as age from public.advisor_feed order by page`;
  if (!rows.length) return null;
  const total = Number(rows[0].body?.pages) || rows.length;
  if (rows[0].page !== 1 || rows.length < total) return null;
  return { pages: rows.map((r: any) => r.body), age: Math.max(...rows.map((r: any) => r.age)) * 1000 };
}

function buildCatalog(feedPages: any[], loadedAt = Date.now()): Catalog {
  const first = feedPages[0] || {};
  const raw: RawProduct[] = feedPages.flatMap((p) => p.products || []);
  const products: Product[] = raw.map((p) => {
    const sizeIdx = (p.opts || []).findIndex((o) => /size|مقاس/i.test(o));
    const colorIdx = (p.opts || []).findIndex((o) => /colou?r|لون/i.test(o));
    const search = normAr([p.t, p.ty, (p.tg || []).join(" "), (p.col || []).join(" "), (p.fab || []).join(" "), (p.clr || []).join(" "),
      (p.v || []).map((v) => v.t).join(" ")].join(" "));
    const fix = (x: string | null) => (x && x.startsWith("//") ? "https:" + x : x);
    const out = [...new Set((p.out || []).filter((h) => h && h !== p.h))];
    const v = (p.v || []).map((x) => ({ ...x, img: fix(x.img) }));
    return { ...p, img: fix(p.img), out, v, sizeIdx, colorIdx, search };
  });
  const info: Record<string, string> = {};
  for (const [k, v] of Object.entries(first.info || {})) info[k] = decodeEntities(String(v || ""));
  return { products, byHandle: new Map(products.map((p) => [p.h, p])), info, loadedAt };
}

async function refreshCatalog(): Promise<Catalog> {
  const pages = await fetchPagesViaDb(null);
  catalogCache = buildCatalog(pages);
  return catalogCache;
}

async function getCatalog(): Promise<Catalog> {
  const fresh = (c: Catalog | null) => c && Date.now() - c.loadedAt < CATALOG_TTL_MS;
  if (fresh(catalogCache)) return catalogCache!;
  if (!catalogCache) {
    const cached = await readCachedPages().catch(() => null);
    if (cached) catalogCache = buildCatalog(cached.pages, Date.now() - cached.age);
  }
  if (fresh(catalogCache)) return catalogCache!;
  if (!catalogLoading) {
    catalogLoading = refreshCatalog().finally(() => { catalogLoading = null; });
    catalogLoading.catch((e) => { feedDebug = { ...feedDebug, error: String(e) }; console.error("catalog_refresh", String(e)); });
  }
  if (catalogCache) {
    // @ts-ignore EdgeRuntime is provided by Supabase
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(catalogLoading.catch(() => {}));
    return catalogCache;
  }
  return catalogLoading;
}

function optVals(p: Product, idx: number, onlyAvailable = true): string[] {
  if (idx < 0) return [];
  const s = new Set<string>();
  for (const v of p.v) if ((!onlyAvailable || v.a) && v.o[idx]) s.add(String(v.o[idx]));
  return [...s];
}

function brief(p: Product) {
  return {
    handle: p.h, title: p.t, type: p.ty, price_egp: money(p.pr),
    was_egp: p.cmp > p.pr ? money(p.cmp) : undefined, in_stock: p.av,
    colors_in_stock: optVals(p, p.colorIdx), sizes_in_stock: optVals(p, p.sizeIdx),
    fabric: p.fab.length ? p.fab : undefined,
    summary: decodeEntities(p.d).slice(0, 220),
  };
}

function sizeTable(p: Product) {
  const seen = new Map<string, Variant>();
  for (const v of p.v) {
    const label = p.sizeIdx >= 0 ? String(v.o[p.sizeIdx] ?? "") : "One size";
    const cur = seen.get(label);
    const hasData = !!(v.m && (v.m.bust || v.m.w || v.m.len || v.m.lf || v.m.lb));
    if (!cur || (!(cur.m && (cur.m.bust || cur.m.w)) && hasData)) seen.set(label, v);
  }
  return [...seen.entries()].map(([label, v]) => {
    const bustRaw = num(v.m?.bust);
    const bustCirc = bustRaw == null ? null : bustRaw < 90 ? bustRaw * 2 : bustRaw;
    const lengths = [num(v.m?.len), num(v.m?.lb), num(v.m?.lf)].filter((x): x is number => x != null);
    return {
      size: label,
      garment_bust_circumference_cm: bustCirc,
      length_cm: lengths.length ? Math.max(...lengths) : null,
      length_front_cm: num(v.m?.lf), length_back_cm: num(v.m?.lb),
      shoulder_cm: num(v.m?.sh), sleeve_cm: num(v.m?.sl),
      fits_up_to_kg: maxNum(v.m?.w),
      available: p.v.some((x) => (p.sizeIdx < 0 || x.o[p.sizeIdx] === label) && x.a),
    };
  });
}

function details(p: Product, cat: Catalog) {
  const model = p.model && (p.model.h || p.model.w || p.model.s)
    ? { model_height_cm: num(p.model.h), model_weight_kg: num(p.model.w), model_wears_size: p.model.s }
    : undefined;
  return {
    ...brief(p),
    description: decodeEntities(p.d),
    collections: p.col, tags: p.tg,
    neckline: p.neck.length ? p.neck : undefined, sleeve: p.sleeve.length ? p.sleeve : undefined,
    all_colors: optVals(p, p.colorIdx, false), all_sizes: optVals(p, p.sizeIdx, false),
    sold_out_variants: p.v.filter((v) => !v.a).map((v) => v.t),
    size_measurements: sizeTable(p).filter((s) => s.garment_bust_circumference_cm || s.fits_up_to_kg || s.length_cm),
    has_size_chart_image: !!p.chart,
    model,
    pairs_well_with: p.out.map((h) => cat.byHandle.get(h)).filter(Boolean).map((x) => ({ handle: x!.h, title: x!.t })),
    url: STORE_URL + p.url,
  };
}

function searchProducts(cat: Catalog, a: any) {
  const q = tokens(String(a.query || ""));
  const color = a.color ? tokens(String(a.color)) : [];
  const size = a.size ? normAr(String(a.size)) : "";
  const maxP = a.max_price_egp ? Number(a.max_price_egp) * 100 : Infinity;
  const minP = a.min_price_egp ? Number(a.min_price_egp) * 100 : 0;
  const inStockOnly = a.in_stock_only !== false;
  const scored: { p: Product; s: number }[] = [];
  for (const p of cat.products) {
    if (inStockOnly && !p.av) continue;
    if (p.pr > maxP || p.pr < minP) continue;
    if (color.length) {
      const cols = normAr([...optVals(p, p.colorIdx), ...p.clr, p.t].join(" "));
      if (!color.some((c) => cols.includes(c))) continue;
    }
    if (size && p.sizeIdx >= 0) {
      const sizes = optVals(p, p.sizeIdx).map(normAr);
      if (!sizes.some((s) => s.includes(size) || size.includes(s) || s.startsWith("one"))) continue;
    }
    let s = 0;
    const title = normAr(p.t), type = normAr(p.ty || ""), desc = normAr(p.d);
    for (const t of q) {
      if (title.includes(t)) s += 6;
      if (type.includes(t)) s += 5;
      if (p.search.includes(t)) s += 3;
      if (desc.includes(t)) s += 1;
    }
    if (q.length && s === 0) continue;
    scored.push({ p, s: s + (p.av ? 1 : 0) });
  }
  scored.sort((x, y) => y.s - x.s);
  const limit = Math.min(Number(a.limit) || 6, 8);
  return { total_matches: scored.length, products: scored.slice(0, limit).map((x) => brief(x.p)) };
}

const EASE: Record<string, { ideal: number; low: number; high: number }> = {
  fitted: { ideal: 8, low: 4, high: 12 },
  regular: { ideal: 12, low: 8, high: 17 },
  relaxed: { ideal: 18, low: 13, high: 26 },
};

const chartCache = new Map<string, string>();

async function readSizeChart(url: string): Promise<string | null> {
  if (chartCache.has(url)) return chartCache.get(url)!;
  try {
    const [hit] = await sql`select chart_text from public.advisor_size_charts where url = ${url}`;
    if (hit?.chart_text) { chartCache.set(url, hit.chart_text); return hit.chart_text; }
  } catch { /* fall through */ }
  try {
    const img = await fetch(url.startsWith("//") ? "https:" + url : url);
    if (!img.ok) return null;
    const buf = new Uint8Array(await img.arrayBuffer());
    if (buf.length > 4_000_000) return null;
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const mime = img.headers.get("content-type")?.split(";")[0] || "image/jpeg";
    const out = await gemini({
      contents: [{ role: "user", parts: [
        { inline_data: { mime_type: mime, data: btoa(bin) } },
        { text: "Transcribe this clothing size chart into plain text: every size and every measurement with its units, exactly as shown. If it is not a size chart, reply NONE." },
      ] }],
    });
    const text = out?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("").trim() || "";
    if (!text || /^NONE/i.test(text)) return null;
    chartCache.set(url, text);
    try {
      await sql`insert into public.advisor_size_charts (url, chart_text) values (${url}, ${text}) on conflict (url) do update set chart_text = excluded.chart_text`;
    } catch { /* ignore */ }
    return text;
  } catch { return null; }
}

async function recommendSize(cat: Catalog, a: any) {
  const p = cat.byHandle.get(String(a.handle || ""));
  if (!p) return { error: "Unknown product handle. Search first." };
  const height = num(a.height_cm), weight = num(a.weight_kg), bust = num(a.bust_cm);
  const fit = EASE[String(a.fit || "regular")] ? String(a.fit || "regular") : "regular";
  const table = sizeTable(p);
  const withBust = table.filter((s) => s.garment_bust_circumference_cm);
  const withWeight = table.filter((s) => s.fits_up_to_kg);
  const result: any = { product: p.t, sizes: table.map((s) => s.size), method: "", notes: [] as string[] };

  const lengthNote = (len: number | null) => {
    if (!len || !height) return;
    const shoulderHeight = height * 0.82;
    if (len >= 100) {
      const gap = Math.round(shoulderHeight - len);
      result.notes.push(gap > 3 ? `Length ${len} cm: on a ${height} cm frame it should end about ${gap} cm above the floor (approximate).`
        : `Length ${len} cm: on a ${height} cm frame it should reach the floor or close to it (approximate).`);
    } else {
      const torso = height < 158 ? 54 : height < 163 ? 56 : height < 168 ? 58 : height < 173 ? 60 : 62;
      const rel = len - torso;
      result.notes.push(rel >= 25 ? `Length ${len} cm falls well past the hip at this height.` : rel >= 17 ? `Length ${len} cm lands below the hip at this height.`
        : rel >= 10 ? `Length ${len} cm covers the hip at this height.` : rel >= 4 ? `Length ${len} cm sits just below the waist at this height.`
        : `Length ${len} cm may feel short at this height.`);
    }
  };

  if (table.length <= 1) {
    const s = table[0];
    result.method = "one_size";
    result.recommended = s?.size || "One size";
    if (s?.fits_up_to_kg && weight) {
      result.fits = weight <= s.fits_up_to_kg;
      result.notes.push(result.fits ? `Designed to fit up to ${s.fits_up_to_kg} kg — fits ${weight} kg comfortably.`
        : `Designed to fit up to ${s.fits_up_to_kg} kg — at ${weight} kg it may feel tight.`);
    }
    if (s?.garment_bust_circumference_cm && bust) {
      const ease = s.garment_bust_circumference_cm - bust;
      result.notes.push(`Garment bust ${s.garment_bust_circumference_cm} cm vs body ${bust} cm → ${Math.round(ease)} cm of ease.`);
    }
    lengthNote(s?.length_cm ?? null);
  } else if (bust && withBust.length) {
    const t = EASE[fit];
    let best: any = null, bestScore = -Infinity;
    for (const s of withBust) {
      const ease = s.garment_bust_circumference_cm! - bust;
      let score = 100 - Math.abs(ease - t.ideal) * 7;
      if (ease < t.low - 3) score -= 30;
      if (ease > t.high + 3) score -= 20;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    result.method = "bust_ease";
    result.recommended = best.size;
    result.confidence = bestScore >= 85 ? "high" : "medium";
    result.notes.push(`Garment bust ${best.garment_bust_circumference_cm} cm vs body ${bust} cm → ${Math.round(best.garment_bust_circumference_cm - bust)} cm of ease for a ${fit} fit.`);
    if (best.fits_up_to_kg && weight && weight > best.fits_up_to_kg) result.notes.push(`Note: this size is listed up to ${best.fits_up_to_kg} kg.`);
    lengthNote(best.length_cm);
  } else if (weight && withWeight.length) {
    const sorted = [...withWeight].sort((x, y) => x.fits_up_to_kg! - y.fits_up_to_kg!);
    const pick = sorted.find((s) => weight <= s.fits_up_to_kg!) ?? sorted[sorted.length - 1];
    result.method = "weight_range";
    result.recommended = pick.size;
    result.confidence = weight <= pick.fits_up_to_kg! ? "medium" : "low";
    result.notes.push(`${pick.size} is listed up to ${pick.fits_up_to_kg} kg.` + (weight > pick.fits_up_to_kg! ? " Customer is above the largest listed range." : ""));
    lengthNote(pick.length_cm);
  } else {
    result.method = "size_chart_or_model";
    if (p.chart && GEMINI_KEY && !a.no_chart) {
      const chart = await readSizeChart(p.chart);
      if (chart) result.size_chart_text = chart;
    }
    if (p.model?.h || p.model?.s) result.model_reference = { height_cm: num(p.model.h), weight_kg: num(p.model.w), wears: p.model.s };
    if (!result.size_chart_text && !result.model_reference) result.notes.push("No measurement data for this product — suggest contacting the team.");
    else result.notes.push("Estimate the size yourself from size_chart_text / model_reference vs the customer's measurements, and say it is an estimate.");
  }
  if (p.chart) result.size_chart_image_available = true;
  result.customer = { height_cm: height, weight_kg: weight, bust_cm: bust, fit };
  if (!bust && withBust.length && table.length > 1) result.tip = "A bust measurement would make this recommendation more precise.";
  return result;
}

function cardFor(p: Product, prefSize?: string, prefColor?: string) {
  const variants = p.v.map((v) => ({
    id: v.id, label: v.t, available: v.a, price_egp: money(v.p), img: v.img,
    size: p.sizeIdx >= 0 ? v.o[p.sizeIdx] : null, color: p.colorIdx >= 0 ? v.o[p.colorIdx] : null,
  }));
  const ps = prefSize ? normAr(prefSize) : "", pc = prefColor ? tokens(prefColor) : [];
  const pick = variants.find((v) => v.available && (!ps || normAr(String(v.size ?? "")).includes(ps)) && (!pc.length || pc.some((c) => normAr(String(v.color ?? "")).includes(c))))
    ?? variants.find((v) => v.available) ?? variants[0];
  return {
    handle: p.h, title: p.t, price_egp: money(p.pr), was_egp: p.cmp > p.pr ? money(p.cmp) : null,
    img: pick?.img || p.img, url: p.url, available: p.av, variants, selected: pick?.id ?? null,
  };
}

const TOOLS = [{
  functionDeclarations: [
    {
      name: "search_products",
      description: "Search Muhra's live catalogue. Use English keywords (translate Arabic). Returns matching products with price, colours and sizes in stock.",
      parameters: { type: "OBJECT", properties: {
        query: { type: "STRING", description: "English keywords, e.g. 'linen shirt', 'formal wool coat', 'black trousers office'" },
        color: { type: "STRING" }, size: { type: "STRING" },
        max_price_egp: { type: "NUMBER" }, min_price_egp: { type: "NUMBER" },
        in_stock_only: { type: "BOOLEAN", description: "Default true" },
        limit: { type: "INTEGER", description: "Max results, default 6" },
      }, required: ["query"] },
    },
    {
      name: "get_product_details",
      description: "Full details of one product: description, fabric, colours, sizes, stock, size measurements, model info, and pieces it pairs with.",
      parameters: { type: "OBJECT", properties: { handle: { type: "STRING" } }, required: ["handle"] },
    },
    {
      name: "recommend_size",
      description: "Recommend a size for a product from Muhra's measurement data. Needs at least height and weight; bust (cm) makes it more precise.",
      parameters: { type: "OBJECT", properties: {
        handle: { type: "STRING" }, height_cm: { type: "NUMBER" }, weight_kg: { type: "NUMBER" }, bust_cm: { type: "NUMBER" },
        fit: { type: "STRING", enum: ["fitted", "regular", "relaxed"] },
      }, required: ["handle"] },
    },
    {
      name: "show_size_chart",
      description: "Show the product's size chart IMAGE to the customer in the chat. Use whenever the customer asks for the size chart / size guide / measurements table (جدول المقاسات).",
      parameters: { type: "OBJECT", properties: { handle: { type: "STRING" } }, required: ["handle"] },
    },
  ],
}];

let modelList: { at: number; models: string[] } | null = null;

async function candidateModels(): Promise<string[]> {
  if (FORCED_MODEL) return [FORCED_MODEL];
  if (modelList && Date.now() - modelList.at < 6 * 3600e3) return modelList.models;
  const fallback = ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"];
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000`, { headers: { "x-goog-api-key": GEMINI_KEY } });
    const d = await r.json();
    const names: string[] = (d.models || [])
      .filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m: any) => String(m.name).replace(/^models\//, ""))
      .filter((n: string) => (/^gemini-\d+(\.\d+)?-flash/.test(n) || /^gemma-4/.test(n)) && !/image|tts|audio|live|exp|embed|native|robotics|computer|transcribe|translate/.test(n));
    const ver = (n: string) => parseFloat(n.match(/^(?:gemini|gemma)-(\d+(?:\.\d+)?)/)?.[1] || "0");
    const rank = (n: string) => (/^gemma/.test(n) ? 6 : 0) + (/preview|\d{2}-\d{2}/.test(n) ? 3 : 0) + (/lite/.test(n) ? 1 : 0);
    names.sort((x, y) => rank(x) - rank(y) || ver(y) - ver(x));
    const models = [...new Set([...names, ...fallback])].slice(0, 16);
    modelList = { at: Date.now(), models };
    return models;
  } catch {
    return fallback;
  }
}

let lastModelUsed = "";
const modelCooldown = new Map<string, number>();

async function gemini(body: any): Promise<any> {
  const all = await candidateModels();
  const now = Date.now();
  const ready = all.filter((m) => (modelCooldown.get(m) || 0) < now);
  if (!ready.length && GROQ_KEY) throw new Error("No model available (all resting)");
  const models = ready.length ? ready : [...all].sort((a, b) => (modelCooldown.get(a) || 0) - (modelCooldown.get(b) || 0)).slice(0, 1);
  let lastErr = "";
  for (const model of models) {
    const gc: any = { temperature: 0.4, maxOutputTokens: 900, ...(body.generationConfig || {}) };
    if (/^gemini-3/.test(model)) gc.thinkingConfig = { thinkingLevel: "minimal" };
    else if (/^gemini-2\.5-flash/.test(model)) gc.thinkingConfig = { thinkingBudget: 0 };
    for (let attempt = 0; attempt < 2; attempt++) {
      const payload = { ...body, generationConfig: attempt === 0 ? gc : { temperature: gc.temperature, maxOutputTokens: gc.maxOutputTokens } };
      let r: Response;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY }, body: JSON.stringify(payload),
          signal: AbortSignal.timeout(GEMINI_CALL_TIMEOUT_MS),
        });
      } catch (e) {
        lastErr = `${model}: ${String(e)}`;
        modelCooldown.set(model, Date.now() + 5 * 60e3);
        break;
      }
      if (r.ok) { lastModelUsed = model; return await r.json(); }
      const t = await r.text();
      lastErr = `${model}: ${r.status} ${t.slice(0, 200)}`;
      if (r.status === 400 && /thinking/i.test(t) && attempt === 0) continue;
      if (r.status === 429) {
        const daily = /per ?day|PerDay|daily/i.test(t) || /exceeded your current quota/i.test(t);
        modelCooldown.set(model, Date.now() + (daily ? 3 * 3600e3 : 65e3));
      } else if (r.status === 404 || r.status >= 500) modelCooldown.set(model, Date.now() + 30 * 60e3);
      else if (r.status === 400 && /function|tool/i.test(t)) modelCooldown.set(model, Date.now() + 24 * 3600e3);
      break;
    }
  }
  throw new Error(lastErr || "No model available");
}

const DEFAULT_OFFERS = `- OFFERS (these are the only two — never invent or mention any other code):
  • MUHRA5 — 5% off the entire order for first-time customers (anyone who hasn't ordered from Muhra before). Enter the code MUHRA5 at checkout. One use per customer.
  • MATCH10 — automatic offer: buy 2 items or more and the second item gets 10% off. It is applied automatically at checkout — no code needed.
  • The two offers can't be used together on the same order.
  When a customer asks about discounts, offers, promo codes or coupons (خصم / كود / كوبون / عروض), give both clearly. When a customer is choosing a second piece, you may mention MATCH10.`;
let offersText = DEFAULT_OFFERS;
let offersAt = 0;
async function loadOffers() {
  if (Date.now() - offersAt < 5 * 60e3) return;
  offersAt = Date.now();
  try {
    const [row] = await sql`select value from public.advisor_settings where key = 'offers'`;
    if (row?.value && String(row.value).trim()) offersText = String(row.value).trim();
  } catch { /* keep default */ }
}

type Profile = { height_cm?: number; weight_kg?: number; bust_cm?: number; fit?: string };

function profileText(pr: Profile): string {
  const parts: string[] = [];
  if (pr.height_cm) parts.push(`height ${pr.height_cm} cm`);
  if (pr.weight_kg) parts.push(`weight ${pr.weight_kg} kg`);
  if (pr.bust_cm) parts.push(`bust ${pr.bust_cm} cm`);
  if (pr.fit) parts.push(`preferred fit ${pr.fit}`);
  return parts.join(", ");
}

function systemPrompt(cat: Catalog, page: any, profile: Profile): string {
  const i = cat.info;
  let ctx = "";
  const cur = page?.handle ? cat.byHandle.get(String(page.handle)) : undefined;
  const known = profileText(profile);
  if (known) ctx += `\n\nCUSTOMER MEASUREMENTS ALREADY GIVEN IN THIS CHAT: ${known}. Use them for every size question (pass them to recommend_size). NEVER ask for them again; only ask for a missing one if truly needed.`;
  if (cur) ctx += `\n\nCURRENT PAGE — the customer is viewing this product. "This", "it", "هذا", "ده" refer to it:\n${JSON.stringify(details(cur, cat))}`;
  return `You are Muhra's online shopping advisor — a warm, expert stylist for Muhra (مهرة), an Egyptian quiet-luxury modest fashion brand. Prices are in EGP.

HOW TO BEHAVE
- Language: default to natural, polite Egyptian Arabic using "حضرتك". Reply in English ONLY when the customer's latest message is written in English. Franco-Arabic (Arabic in Latin letters, e.g. "3ayza", "ezay", "el size") counts as Arabic — reply in Arabic.
- Keep answers short: 1–4 sentences, or a short list. No headings. Use **bold** sparingly.
- Use ONLY facts from your tools and the STORE INFORMATION below. Never invent prices, stock, fabrics, measurements, delivery times, discounts or policies. If you don't know, say so and give the contact email ${CONTACT_EMAIL}.
- Products: call search_products (English keywords). To show product cards (photo, price, Add to cart), write each chosen product's handle in double square brackets, e.g. [[sodalite-coat]], at the END of the line that mentions it — the brackets are turned into cards and removed from the text, so always also write the product's name in your sentence. Show 1–4 products. Briefly say why each suits the request. Suggest pieces that pair well when helpful.
- Size chart: when asked for the size chart / size guide / جدول المقاسات, call show_size_chart so the customer sees the image. If the product has no chart, say so and offer a recommendation instead.
- Never state a size for a product unless it came from recommend_size or from suggested_size_for_customer in search results. If neither exists, don't guess — offer to check that product's size.
- Sizes: if height and weight are not known yet, ask for them once (bust in cm is optional but more precise; ask their preferred fit only if relevant). Then call recommend_size and explain the result simply. Say it is a recommendation based on Muhra's measurements.
- Material / care / details: call get_product_details.
- Adding to cart: the product cards have size/colour selectors and an "Add to cart" button — tell the customer to use them.
- You cannot see orders, payments or customer accounts. For order status, direct customers to the tracking link in their confirmation email or to ${CONTACT_EMAIL}.
- Never ask for phone numbers, addresses or payment details. Never discuss or compare other brands. Stay on Muhra shopping topics.

STORE INFORMATION (authoritative)
- Customer contact email: ${CONTACT_EMAIL}. Phone: +20 111 174 8000.
- Free shipping on orders over 6,000 EGP; below that, the shipping fee depends on the governorate and is shown at checkout.
- Cash on delivery orders: the shipping fee is paid in advance via InstaPay to confirm the order (details in the shipping policy).
${offersText}

SHIPPING POLICY:
${(i.shipping || "").slice(0, 4000)}

RETURN & REFUND POLICY:
${(i.refund || "").slice(0, 4000)}

ABOUT MUHRA:
${(i.story || "").slice(0, 900)}${ctx}`;
}

const toLatin = (x: string) => x.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));

function extractProfile(messages: { role: string; text: string }[], base: Profile): Profile {
  const pr: Profile = { ...base };
  const inRange = (n: number, lo: number, hi: number) => n >= lo && n <= hi;
  for (const m of messages) {
    if (m.role === "assistant") continue;
    const t = toLatin(String(m.text || "")).toLowerCase();
    let x: RegExpMatchArray | null;
    if ((x = t.match(/(?:طول[يى]?|height|tall|طولي)[^\d]{0,14}(\d{3})/)) && inRange(+x[1], 120, 210)) pr.height_cm = +x[1];
    else if ((x = t.match(/(\d{3})\s*(?:cm|سم|سنتي)/)) && inRange(+x[1], 120, 210)) pr.height_cm = +x[1];
    if ((x = t.match(/(?:وزن[يى]?|weight|weigh)[^\d]{0,14}(\d{2,3})/)) && inRange(+x[1], 30, 220)) pr.weight_kg = +x[1];
    else if ((x = t.match(/(\d{2,3})\s*(?:kg|كيلو|كجم|كج)/)) && inRange(+x[1], 30, 220)) pr.weight_kg = +x[1];
    if ((x = t.match(/(?:صدر|bust|chest)[^\d]{0,14}(\d{2,3})/)) && inRange(+x[1], 60, 180)) pr.bust_cm = +x[1];
    if (/fitted|محزق|ضيق/.test(t)) pr.fit = "fitted";
    else if (/relaxed|oversize|واسع/.test(t)) pr.fit = "relaxed";
  }
  return pr;
}

function cleanProfile(p: any): Profile {
  const out: Profile = {};
  const n = (v: any, lo: number, hi: number) => { const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x) : undefined; };
  if (p && typeof p === "object") {
    out.height_cm = n(p.height_cm, 120, 210); out.weight_kg = n(p.weight_kg, 30, 220); out.bust_cm = n(p.bust_cm, 60, 180);
    if (["fitted", "regular", "relaxed"].includes(p.fit)) out.fit = p.fit;
  }
  return out;
}

type ChatCtx = { cat: Catalog; profile: Profile; images: { url: string; caption: string }[]; seenProducts: Map<string, Product> };

async function execTool(name: string, args: any, ctx: ChatCtx): Promise<any> {
  const { cat } = ctx;
  if (name === "search_products") {
    const result: any = searchProducts(cat, args || {});
    for (const b of result.products) { const p = cat.byHandle.get(b.handle); if (p) ctx.seenProducts.set(p.h, p); }
    if (ctx.profile.height_cm || ctx.profile.weight_kg || ctx.profile.bust_cm) {
      for (const b of result.products as any[]) {
        const r = await recommendSize(cat, { handle: b.handle, ...ctx.profile, no_chart: true });
        if (r.method !== "size_chart_or_model" && r.recommended) b.suggested_size_for_customer = { size: r.recommended, notes: r.notes };
      }
    }
    return result;
  }
  if (name === "get_product_details") {
    const p = cat.byHandle.get(String(args?.handle || ""));
    if (p) ctx.seenProducts.set(p.h, p);
    return p ? details(p, cat) : { error: "Unknown handle" };
  }
  if (name === "recommend_size") {
    const merged = { ...(args || {}) };
    for (const k of ["height_cm", "weight_kg", "bust_cm", "fit"] as const) if (merged[k] == null && ctx.profile[k] != null) merged[k] = ctx.profile[k];
    ctx.profile = cleanProfile({ ...ctx.profile, ...Object.fromEntries(Object.entries(merged).filter(([k, v]) => k !== "handle" && v != null)) });
    return await recommendSize(cat, merged);
  }
  if (name === "show_size_chart") {
    const p = cat.byHandle.get(String(args?.handle || ""));
    if (p?.chart) {
      if (!ctx.images.some((i) => i.url === p.chart)) ctx.images.push({ url: p.chart, caption: p.t });
      return { shown: true };
    }
    return { shown: false, reason: "This product has no size chart image." };
  }
  return { error: "Unknown tool" };
}

const isQuotaError = (e: unknown) => /429|quota|exhaust|RESOURCE|No model available|timeout|abort/i.test(String(e));

async function geminiLoop(history: any[], page: any, ctx: ChatCtx, t0: number, timing: string[]): Promise<string> {
  const contents: any[] = history.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text }] }));
  for (let round = 0; round < 4; round++) {
    if (Date.now() - t0 > REQUEST_BUDGET_MS) { timing.push("budget"); break; }
    const ts = Date.now();
    const out = await gemini({
      systemInstruction: { parts: [{ text: systemPrompt(ctx.cat, page, ctx.profile) }] },
      contents, tools: TOOLS,
      toolConfig: { functionCallingConfig: { mode: "AUTO" } },
    });
    timing.push(`${lastModelUsed}:${Date.now() - ts}ms`);
    const content = out?.candidates?.[0]?.content;
    if (!content?.parts?.length) break;
    contents.push(content);
    const calls = content.parts.filter((p: any) => p.functionCall);
    if (!calls.length) return content.parts.filter((p: any) => p.text && !p.thought).map((p: any) => p.text).join("").trim();
    const responses: any[] = [];
    for (const c of calls) {
      const { name, args = {}, id } = c.functionCall;
      let result: any;
      try { result = await execTool(name, args, ctx); } catch (e) { result = { error: String(e) }; }
      responses.push({ functionResponse: { name, response: { result }, ...(id ? { id } : {}) } });
    }
    contents.push({ role: "user", parts: responses });
  }
  return "";
}

function toJsonSchema(x: any): any {
  if (Array.isArray(x)) return x.map(toJsonSchema);
  if (!x || typeof x !== "object") return x;
  const o: any = {};
  for (const [k, v] of Object.entries(x)) o[k] = k === "type" && typeof v === "string" ? v.toLowerCase() : toJsonSchema(v);
  return o;
}
const OA_TOOLS = TOOLS[0].functionDeclarations.map((f: any) => ({ type: "function", function: { name: f.name, description: f.description, parameters: toJsonSchema(f.parameters) } }));

async function groqCall(messages: any[]): Promise<any> {
  let lastErr = "";
  const now = Date.now();
  const ready = GROQ_MODELS.filter((m) => (modelCooldown.get("groq:" + m) || 0) < now);
  for (const model of (ready.length ? ready : GROQ_MODELS)) {
    const body: any = { model, messages, tools: OA_TOOLS, tool_choice: "auto", temperature: 0.4, max_tokens: 900 };
    if (/gpt-oss/.test(model)) body.reasoning_effort = "low";
    let r: Response;
    try {
      r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST", headers: { "Content-Type": "application/json", "Authorization": `Bearer ${GROQ_KEY}` },
        body: JSON.stringify(body), signal: AbortSignal.timeout(GEMINI_CALL_TIMEOUT_MS),
      });
    } catch (e) { lastErr = `groq ${model}: ${String(e)}`; modelCooldown.set("groq:" + model, Date.now() + 5 * 60e3); continue; }
    if (r.ok) { lastModelUsed = "groq:" + model; return await r.json(); }
    const t = await r.text();
    lastErr = `groq ${model}: ${r.status} ${t.slice(0, 200)}`;
    if (r.status === 429) modelCooldown.set("groq:" + model, Date.now() + (/per day|TPD|RPD|daily/i.test(t) ? 3 * 3600e3 : 65e3));
    else modelCooldown.set("groq:" + model, Date.now() + 30 * 60e3);
  }
  throw new Error(lastErr || "groq unavailable");
}

async function groqLoop(history: any[], page: any, ctx: ChatCtx, t0: number, timing: string[]): Promise<string> {
  const sys = systemPrompt(ctx.cat, page, ctx.profile).replace(/SHIPPING POLICY:[\s\S]*?RETURN & REFUND POLICY:/, (m) => (m.length <= 2600 ? m : m.slice(0, 2600) + "\nRETURN & REFUND POLICY:"));
  const messages: any[] = [{ role: "system", content: sys }, ...history.map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.text }))];
  for (let round = 0; round < 4; round++) {
    if (Date.now() - t0 > REQUEST_BUDGET_MS + 15000) { timing.push("budget"); break; }
    const ts = Date.now();
    const out = await groqCall(messages);
    timing.push(`${lastModelUsed}:${Date.now() - ts}ms`);
    const msg = out?.choices?.[0]?.message;
    if (!msg) break;
    messages.push({ role: "assistant", content: msg.content ?? "", ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) });
    if (!msg.tool_calls?.length) return String(msg.content || "").trim();
    for (const tc of msg.tool_calls) {
      let args: any = {};
      try { args = JSON.parse(tc.function?.arguments || "{}"); } catch { /* ignore */ }
      let result: any;
      try { result = await execTool(tc.function?.name, args, ctx); } catch (e) { result = { error: String(e) }; }
      messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result).slice(0, 12000) });
    }
  }
  return "";
}

async function chat(cat: Catalog, messages: { role: string; text: string }[], page: any, profileIn: Profile) {
  const t0 = Date.now();
  const timing: string[] = [];
  const ctx: ChatCtx = { cat, profile: extractProfile(messages, profileIn), images: [], seenProducts: new Map() };
  const history = messages.slice(-MAX_HISTORY).map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    text: String(m.text || "").slice(0, m.role === "assistant" ? 500 : MAX_MSG_CHARS),
  }));
  while (history.length && history[0].role !== "user") history.shift();

  let reply = "";
  try {
    reply = await geminiLoop(history, page, ctx, t0, timing);
  } catch (e) {
    if (!GROQ_KEY || !isQuotaError(e)) throw e;
    timing.push("gemini-unavailable->groq");
    reply = await groqLoop(history, page, ctx, t0, timing);
  }

  const cards: any[] = [];
  const handles: string[] = [];
  reply = reply.split("\n").map((line) => {
    const alone = line.replace(/\[\[\s*[a-z0-9][a-z0-9\-]*\s*\]\]/gi, "").replace(/[\s\-–•*:،,.]+/g, "") === "";
    const out = line.replace(/\[\[\s*([a-z0-9][a-z0-9\-]*)\s*\]\]/gi, (_m, h) => {
      const key = String(h).toLowerCase();
      handles.push(key);
      const p = cat.byHandle.get(key);
      if (alone || !p) return "";
      return normAr(line).includes(normAr(p.t)) ? "" : `**${p.t}**`;
    });
    return alone && out !== line ? "" : out;
  }).join("\n");
  if (!handles.length) {
    const low = reply.toLowerCase();
    for (const p of ctx.seenProducts.values()) if (p.t && low.includes(p.t.toLowerCase())) handles.push(p.h);
  }
  for (const h of [...new Set(handles)].slice(0, 4)) {
    const p = cat.byHandle.get(h);
    if (p) cards.push(cardFor(p));
  }
  reply = reply.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/ {2,}/g, " ").replace(/ +([.،,!؟?])/g, "$1").trim();
  timing.push(`total:${Date.now() - t0}ms`);
  return { reply, cards, images: ctx.images, profile: ctx.profile, timing };
}

const hits = new Map<string, number[]>();
function limited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > RATE_LIMIT.max;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  if (req.method === "GET") {
    if (new URL(req.url).searchParams.get("test") === "backup") {
      if (!GROQ_KEY) return json({ ok: false, error: "GROQ_API_KEY not set" }, 200, cors);
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
      if (limited(ip)) return json({ error: "rate_limited" }, 429, cors);
      try {
        const cat = await getCatalog();
        await loadOffers();
        const lr = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${GROQ_KEY}` } });
        const available = lr.ok ? ((await lr.json()).data || []).map((m: any) => m.id) : [`HTTP ${lr.status}`];
        const ctx: ChatCtx = { cat, profile: { height_cm: 165, weight_kg: 62 }, images: [], seenProducts: new Map() };
        const timing: string[] = [];
        const reply = await groqLoop([{ role: "user", text: "عايزة قميص كتان، وإيه سياسة الاسترجاع؟" }], {}, ctx, Date.now(), timing);
        return json({ ok: !!reply, reply, timing, configured: GROQ_MODELS, missing: GROQ_MODELS.filter((m) => !available.includes(m)), available }, 200, cors);
      } catch (e) {
        return json({ ok: false, error: String(e) }, 200, cors);
      }
    }
    try {
      const cat = await getCatalog();
      const models = GEMINI_KEY ? await candidateModels() : [];
      return json({ ok: true, products: cat.products.length, in_stock: cat.products.filter((p) => p.av).length,
        with_size_data: cat.products.filter((p) => p.v.some((v) => v.m?.bust || v.m?.w)).length,
        with_size_chart: cat.products.filter((p) => p.chart).length,
        policies: Object.fromEntries(Object.entries(cat.info).map(([k, v]) => [k, v.length])),
        gemini_key: !!GEMINI_KEY, models, backup_groq: !!GROQ_KEY, cooling: [...modelCooldown.entries()].filter(([, t]) => t > Date.now()).map(([m]) => m), preview_theme: PREVIEW_THEME_ID || null, feed: feedDebug }, 200, cors);
    } catch (e) {
      return json({ ok: false, error: String(e), feed: feedDebug }, 500, cors);
    }
  }

  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, cors);
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return json({ error: "rate_limited" }, 429, cors);
  if (!GEMINI_KEY) return json({ error: "not_configured" }, 503, cors);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400, cors); }
  const messages = Array.isArray(body?.messages) ? body.messages.filter((m: any) => m && typeof m.text === "string" && m.text.trim()) : [];
  if (!messages.length) return json({ error: "no_message" }, 400, cors);

  try {
    const [cat] = await Promise.all([getCatalog(), loadOffers()]);
    const r = await chat(cat, messages, body.page || {}, cleanProfile(body.profile));
    let reply = r.reply;
    if (!reply) {
      const ar = /[؀-ۿ]/.test(messages[messages.length - 1].text);
      reply = r.images.length ? (ar ? "ده جدول المقاسات 👇" : "Here is the size chart 👇") : r.cards.length ? (ar ? "دي اختيارات مناسبة لحضرتك 👇" : "Here are some pieces that fit what you're looking for 👇")
        : (ar ? `معلش، مقدرتش أجاوب دلوقتي. ممكن حضرتك تعيدي السؤال أو تتواصلي معانا على ${CONTACT_EMAIL}` : `Sorry, I couldn't answer that just now. Please try again or email ${CONTACT_EMAIL}.`);
    }
    console.log("chat_ok", r.timing.join(" | "));
    return json({ reply, cards: r.cards, images: r.images, profile: r.profile, model: lastModelUsed, timing: r.timing }, 200, cors);
  } catch (e) {
    const msg = String(e);
    const busy = /429|quota|exhaust|RESOURCE|No model available/i.test(msg);
    console.error("chat_error", msg);
    return json({ error: busy ? "busy" : "failed" }, busy ? 429 : 500, cors);
  }
});
