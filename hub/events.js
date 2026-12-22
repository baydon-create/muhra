'use strict';
/* Events (البازارات): prepare a bazaar, print barcode labels, follow its Shopify POS sales, record its costs, count what came back.
   Tables: hq_events, hq_event_items, hq_pos_orders, and hq_fin_expenses rows with event_id. Access: hq_events_ok() (admins + can_events).
   Selling happens in the Shopify POS app, which also takes sold pieces off stock; nothing here writes stock.
   A sale counts for the event whose days it falls in, where a day ends at 6 am (sales are often typed in after closing),
   unless someone moved it by hand (pinned). */

const EV_DAY_END = 6;                    // hours after midnight that still belong to the day before
const EV_TZ = 'Africa/Cairo';
const EV_SALES_EVERY = 5 * 60e3;         // refresh sales by itself when older than this
const EV_STOCK_EVERY = 30 * 60e3;        // stock used for the warehouse warning
const EV_COST_CATS = ['booth', 'transport', 'event_staff', 'packaging', 'equipment', 'gifting', 'misc'];
const LABEL = { w: 79, h: 26 };          // sticker size in mm
const SCAN_LIB = { src: 'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js', sri: 'sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+' };
S.ev = { loaded: false, loading: null, error: false, events: [], items: [], orders: [], costs: [], tab: 'prep', q: '', show: '', syncing: false, syncErr: '' };
const EV_ERR = {
  needs_write_products: 'تطبيق الـ hub محتاج صلاحية تعديل المنتجات في Shopify',
  not_allowed: 'مش مسموح لك بالخطوة دي'
};
const canEvents = () => !!(S.me && (isAdmin() || S.me.can_events));

/* ───────── DATA ───────── */
function loadEvents(force) {
  if (S.ev.loading) return S.ev.loading;
  if (S.ev.loaded && !force) return Promise.resolve();
  S.ev.loading = (async () => {
    const r = await Promise.all([
      sb.from('hq_events').select('*').order('starts_on', { ascending: false }).order('id'),
      finPages(() => sb.from('hq_event_items').select('*').order('id')),
      finPages(() => sb.from('hq_pos_orders').select('*').order('placed_at', { ascending: false }).order('order_id')),
      finPages(() => sb.from('hq_fin_expenses').select('*').not('event_id', 'is', null).order('spent_on', { ascending: false }).order('id'))
    ]);
    S.ev.loading = null; S.ev.loaded = true;
    const bad = r.find(x => x.error);
    S.ev.error = !!bad;
    if (bad) { console.error('events load', bad.error); return; }
    [S.ev.events, S.ev.items, S.ev.orders, S.ev.costs] = r.map(x => x.data || []);
    S.ev.items.sort((a, b) => a.title.localeCompare(b.title) || String(a.variant_title || '').localeCompare(String(b.variant_title || '')));
    Object.keys(evPending).forEach(id => { const it = S.ev.items.find(x => x.id === id); if (it) Object.assign(it, evPending[id].patch); });   // edits still being saved win
  })();
  return S.ev.loading;
}
async function evReload() { await loadEvents(true); renderAll(); }
function evSubscribe() {
  if (S.ev.sub) return; S.ev.sub = true;
  const soon = () => debounce('ev', evReload, 900);
  sb.channel('hub-events')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hq_events' }, soon)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hq_event_items' }, soon).subscribe();
  setInterval(() => { const e = evCur(); if (e && !document.hidden && evState(e).k === 'live') evSyncSales(e, true); }, EV_SALES_EVERY);
}
const evCur = () => S.route === 'events' && S.routeArg ? S.ev.events.find(e => e.id === S.routeArg) || null : null;
const evItems = id => S.ev.items.filter(i => i.event_id === id);
const evCosts = id => S.ev.costs.filter(c => c.event_id === id);
const evBizDay = ts => new Intl.DateTimeFormat('en-CA', { timeZone: EV_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(new Date(ts).getTime() - EV_DAY_END * 3600e3));
/* Events are sorted newest first, so when two overlap the later one takes the sale. */
function evOfOrder(o) {
  if (o.pinned) return o.event_id || null;
  const d = evBizDay(o.placed_at), e = S.ev.events.find(x => d >= x.starts_on && d <= x.ends_on);
  return e ? e.id : null;
}
const evOrders = id => S.ev.orders.filter(o => !o.cancelled && evOfOrder(o) === id);
function evSold(id) {
  const m = {};
  evOrders(id).forEach(o => (o.lines || []).forEach(l => {
    const k = l.variant_id || 'x:' + l.title + (l.variant_title || '');
    (m[k] = m[k] || { variant_id: l.variant_id, title: l.title, variant_title: l.variant_title, qty: 0 }).qty += +l.qty || 0;
  }));
  return m;
}
function evState(e) {
  const t = evBizDay(Date.now());
  if (e.closed_at) return { k: 'closed', n: 'مقفول', cls: '' };
  if (t < e.starts_on) return { k: 'prep', n: 'بيتجهز', cls: 'soon' };
  if (t <= e.ends_on) return { k: 'live', n: 'شغال دلوقتي', cls: 'okp' };
  return { k: 'count', n: 'مستني الجرد', cls: 'late' };
}
function evCalc(e) {
  const os = evOrders(e.id), items = evItems(e.id), c = { orders: os.length, net: 0, units: 0, cogs: 0, noCost: 0, pays: {}, costs: sumBy(evCosts(e.id), 'amount') };
  os.forEach(o => {
    c.net += +o.net || 0;
    (o.lines || []).forEach(l => { const q = +l.qty || 0; c.units += q; if (+l.cost > 0) c.cogs += q * l.cost; else c.noCost += q; });
    Object.entries(o.payments || {}).forEach(([g, a]) => { const k = evPay(g); c.pays[k] = (c.pays[k] || 0) + (+a || 0); });
  });
  c.profit = c.net - c.cogs - c.costs;
  c.planned = sumBy(items, 'qty'); c.packed = sumBy(items.filter(i => i.packed), 'qty');
  return c;
}
const evPay = g => { const s = String(g).toLowerCase(); return s === 'cash' ? 'كاش' : /wallet|vodafone|محفظ/.test(s) ? 'محفظة' : /card|paymob|visa|كارت|فيزا/.test(s) ? 'كارت' : /instapay/.test(s) ? 'InstaPay' : g; };
const evDates = e => e.starts_on === e.ends_on ? fmtDay(e.starts_on) : fmtShort(e.starts_on) + ' – ' + fmtShort(e.ends_on);
const pcs = n => cntAr(n, 'قطعة واحدة', 'قطعتين', 'قطع', 'قطعة');

/* Taken / sold / returned for every variant: the list plus anything sold that was never on it. */
function evCount(e) {
  const sold = evSold(e.id), seen = new Set();
  const rows = evItems(e.id).map(i => {
    seen.add(i.variant_id);
    const s = sold[i.variant_id] ? sold[i.variant_id].qty : 0, taken = i.packed ? i.qty : 0;
    return { it: i, id: i.variant_id, title: i.title, variant_title: i.variant_title, taken, sold: s, back: i.returned_qty, expect: Math.max(0, taken - s), miss: i.returned_qty == null ? null : taken - s - i.returned_qty };
  }).filter(r => r.taken || r.sold || r.back);
  const extra = Object.entries(sold).filter(([k]) => !seen.has(k)).map(([, s]) => s);
  return { rows, extra, todo: rows.filter(r => r.back == null && r.expect > 0), missing: rows.filter(r => r.miss > 0), over: rows.filter(r => r.miss < 0 || (r.back == null && r.sold > r.taken)) };
}

/* ───────── VARIANTS & STOCK ───────── */
function evVariants() {
  if (S.ev._vFrom === S.products) return S.ev._v;
  const list = [], map = {}, codes = {};
  S.products.filter(p => p.status !== 'ARCHIVED').forEach(p => (p.variants || []).forEach(v => {
    const x = { pid: p.id, id: String(v.id), title: p.title, vt: v.title === 'Default Title' ? '' : v.title || '', stock: v.inventory, code: v.barcode ? String(v.barcode).trim() : '', known: 'barcode' in v, img: p.image };
    x.hay = [p.title, x.vt, v.sku, x.code].join(' ').toLowerCase();
    list.push(x); map[x.id] = x; if (x.code) (codes[x.code] = codes[x.code] || []).push(x);
  }));
  S.ev._vFrom = S.products; S.ev._v = { list, map, codes };
  return S.ev._v;
}
const evVar = id => evVariants().map[String(id)] || null;
function evFind(q) {
  const ws = q.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!ws.length) return [];
  return evVariants().list.filter(x => ws.every(w => x.hay.includes(w)));
}
const latinDigits = s => String(s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const evCodeHits = code => evVariants().codes[latinDigits(code).trim()] || [];
const evByCode = code => { const h = evCodeHits(code); return h.length === 1 ? h[0] : null; };   // a code shared by several variants never picks one by itself
/* What stays in the warehouse for website orders once every open event has taken its pieces.
   Sold pieces are already off Shopify stock, so only the unsold ones are subtracted. */
function evLeft(vid) {
  const v = evVar(vid); if (!v || v.stock == null) return null;
  let out = 0;
  S.ev.events.filter(e => !e.closed_at && dayDiff(e.ends_on) >= -3).forEach(e => {
    const i = S.ev.items.find(x => x.event_id === e.id && x.variant_id === String(vid)); if (!i) return;
    const s = (S.ev._sold && S.ev._sold[e.id] || {})[vid];
    out += Math.max(0, i.qty - (s ? s.qty : 0));
  });
  return v.stock - out;
}
function evLeftPill(vid) {
  const l = evLeft(vid);
  if (l == null) return '';
  if (l < 0) return '<span class="pill late">' + ic('alert', 13) + ' أكتر من المخزون بـ ' + -l + '</span>';
  if (l === 0) return '<span class="pill soon">' + ic('alert', 13) + ' مش هيفضل حاجة للموقع</span>';
  return '<span class="pill">هيفضل ' + l + ' في المخزن</span>';
}
function evFreshStock() {
  if (S._prodSyncing || !S.products.length || S.ev._stockTry > Date.now() - EV_STOCK_EVERY) return;
  if (Date.now() - (S.prodSyncedAt || 0) > EV_STOCK_EVERY || evVariants().list.some(v => !v.known)) { S.ev._stockTry = Date.now(); syncProducts(true); }
}

/* ───────── SAVING ───────── */
const evPending = {};      // item id -> { patch, timer }: quick taps are joined into one save
function evPatchItem(it, patch, wait = 450) {
  Object.assign(it, patch);
  const p = evPending[it.id] = evPending[it.id] || { patch: {} };
  Object.assign(p.patch, patch); clearTimeout(p.timer);
  p.timer = setTimeout(async () => {
    const send = p.patch; delete evPending[it.id];
    const { error } = await sb.from('hq_event_items').update(send).eq('id', it.id);
    if (error) { console.error(error); toast('لم يتم الحفظ — حاول مرة أخرى', 3000); evReload(); }
  }, wait);
}
function evSetQty(e, vid, n) {
  n = Math.min(9999, Math.max(0, Math.round(n) || 0));
  const it = S.ev.items.find(i => i.event_id === e.id && i.variant_id === String(vid));
  if (it && n === it.qty) return;
  if (it && n > 0) {
    const was = it.packed;
    evPatchItem(it, { qty: n, packed: false });
    if (was) toast('الكمية اتغيرت. علّم عليها تاني لما تتعبّى');
    return;
  }
  if (it) return evRemove(it);
  if (n > 0) return evAdd(e, vid, n);
}
const evAdding = {};
async function evAdd(e, vid, n) {
  const v = evVar(vid), k = e.id + vid; if (!v) return;
  if (evAdding[k]) { evAdding[k].n += n; return; }          // scanned again before the first save came back
  const job = evAdding[k] = { n };
  const { data, error } = await sb.from('hq_event_items').insert({ event_id: e.id, product_id: v.pid, variant_id: v.id, title: v.title, variant_title: v.vt || null, qty: n, created_by: S.me.id }).select().single();
  delete evAdding[k];
  if (error) {
    if (error.code === '23505') { await evReload(); const it = S.ev.items.find(i => i.event_id === e.id && i.variant_id === v.id); if (it) evSetQty(e, vid, it.qty + job.n); evDraw(); return; }
    console.error(error); toast('لم يتم الحفظ — حاول مرة أخرى', 3000); return;
  }
  if (!S.ev.items.some(i => i.id === data.id)) S.ev.items.push(data);
  if (job.n > n) evPatchItem(S.ev.items.find(i => i.id === data.id), { qty: job.n });
  S.ev.items.sort((a, b) => a.title.localeCompare(b.title) || String(a.variant_title || '').localeCompare(String(b.variant_title || '')));
  evDraw();
}
async function evRemove(it) {
  if (evPending[it.id]) { clearTimeout(evPending[it.id].timer); delete evPending[it.id]; }
  S.ev.items = S.ev.items.filter(x => x.id !== it.id); evDraw();
  const { error } = await sb.from('hq_event_items').delete().eq('id', it.id);
  if (error) { console.error(error); toast('لم يتم الحذف — حاول مرة أخرى', 3000); evReload(); }
}
async function evSyncSales(e, quiet) {
  if (S.ev.syncing) return;
  S.ev.syncing = true; S.ev._syncTry = Object.assign(S.ev._syncTry || {}, { [e.id]: Date.now() }); if (!quiet) renderAll();
  try {
    const { data, error } = await sb.functions.invoke('events-shopify', { body: { action: 'sales', event_id: e.id } });
    if (error || (data && data.error)) throw new Error((data && data.error) || error.message);
    S.ev.syncErr = data.partial ? 'البازار أقدم من ٦٠ يوم، وShopify مش بيبعت كل مبيعاته' : data.complete === false ? 'المبيعات كتير، ومتسحبتش كلها' : '';
    await loadEvents(true);
    if (!quiet) toast('اتحدثت المبيعات');
  } catch (x) { console.error('sales sync', x); S.ev.syncErr = 'تعذر سحب المبيعات من Shopify'; if (!quiet) toast(S.ev.syncErr, 3000); }
  finally { S.ev.syncing = false; renderAll(); }
}

/* ───────── PAGE ───────── */
function evDraw() { if (S.route === 'events') { S.ev._force = true; renderAll(); } }
function viewEvents(v) {
  /* A live update must not wipe what someone is typing: wait until they leave the box. */
  const a = document.activeElement, typing = a && v.contains(a) && a.matches('input:not([type=checkbox])');
  const key = S.routeArg || '';
  if (typing && !S.ev._force && S.ev._key === key && !S.ev._late) {
    S.ev._late = true;
    a.addEventListener('blur', () => { S.ev._late = false; setTimeout(evDraw, 150); }, { once: true });
    return;
  }
  if (typing && !S.ev._force && S.ev._key === key) return;
  const keep = typing && a.id ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
  S.ev._force = false; S.ev._late = false; S.ev._key = key;
  if (!S.ev.loaded) {
    v.innerHTML = '<div class="empty">جاري تحميل البازارات…</div>';
    evSubscribe(); loadEvents().then(renderAll); return;
  }
  if (S.ev.error) { v.innerHTML = '<div class="empty">تعذر تحميل البازارات<br><button class="btn" id="evRetry" style="margin-top:12px">حاول تاني</button></div>'; $('#evRetry').onclick = evReload; return; }
  evFreshStock();
  S.ev._sold = Object.fromEntries(S.ev.events.filter(e => !e.closed_at).map(e => [e.id, evSold(e.id)]));
  const e = evCur();
  if (e) evDetail(v, e); else evList(v);
  if (keep) { const n = $('#' + keep.id); if (n) { n.focus(); try { n.setSelectionRange(keep.s, keep.e); } catch {} } }
}
function evList(v) {
  const es = S.ev.events, again = sumBy(relabelRows(), 'n');
  v.innerHTML = '<div class="toolbar"><span class="grow muted small">' + (es.length ? cntAr(es.length, 'بازار واحد', 'بازارين', 'بازارات', 'بازار') : '') + '</span>' + (again ? '<button class="btn sm pri" id="evAgain">' + ic('printer') + ' اطبع ليبل الباركود الجديد (' + again + ')</button>' : '') + '<button class="btn sm" id="evLabels">' + ic('printer') + ' اطبع ليبل باركود</button></div>' +
    (es.length ? '<div class="evgrid">' + es.map(e => {
      const s = evState(e), c = evCalc(e);
      return '<button class="card evcard" data-ev="' + e.id + '"><span class="row"><b class="grow" dir="auto">' + esc(e.name) + '</b><span class="pill ' + s.cls + '">' + s.n + '</span></span>' +
        '<span class="muted small">' + ic('cal', 14) + ' ' + evDates(e) + (e.place ? ' · <bdi>' + esc(e.place) + '</bdi>' : '') + '</span>' +
        '<span class="evnums"><span><b>' + c.packed + '<small>/' + c.planned + '</small></b>قطع متعبّية</span><span><b>' + finMoney(c.net, false) + '</b>المبيعات</span><span><b>' + finMoney(c.profit, false) + '</b>الربح</span></span></button>';
    }).join('') + '</div>' : '<div class="empty">مفيش بازارات لسه.<br><button class="btn pri" id="evFirst" style="margin-top:12px">ضيف أول بازار</button></div>');
  $$('[data-ev]', v).forEach(b => b.onclick = () => { S.ev.tab = 'prep'; S.ev.q = ''; S.ev.show = ''; go('events', b.dataset.ev); });
  $('#evLabels').onclick = () => openLabels([], true);
  if ($('#evAgain')) $('#evAgain').onclick = () => openLabels(relabelRows(), true);
  if ($('#evFirst')) $('#evFirst').onclick = () => openEventForm();
}
const EV_TABS = [['prep', 'البضاعة'], ['sales', 'المبيعات'], ['costs', 'المصاريف'], ['count', 'الجرد والملخص']];
function evDetail(v, e) {
  const s = evState(e), c = evCalc(e), n = { prep: evItems(e.id).length, sales: c.orders, costs: evCosts(e.id).length };
  if (s.k !== 'prep' && dayDiff(e.ends_on) >= -8 && !S.ev.syncing && Date.now() - Math.max(new Date(e.sales_synced_at || 0), (S.ev._syncTry || {})[e.id] || 0) > EV_SALES_EVERY) setTimeout(() => evSyncSales(e, true), 0);
  v.innerHTML = '<div class="evhead"><button class="btn sm ghost" id="evBack">' + ic('chevR', 18) + ' كل البازارات</button><div class="grow"><b class="evname" dir="auto">' + esc(e.name) + '</b><span class="muted small">' + evDates(e) + (e.place ? ' · <bdi>' + esc(e.place) + '</bdi>' : '') + '</span></div><span class="pill ' + s.cls + '">' + s.n + '</span><button class="btn sm" id="evEdit">' + ic('edit') + ' تعديل</button></div>' +
    (e.note ? '<div class="desc small evnote" dir="auto">' + esc(e.note) + '</div>' : '') +
    '<div class="kpis fin-kpis evk">' +
      fkpi('الربح', finMoney(c.profit), 'بعد البضاعة والمصاريف', c.profit < 0 ? 'neg' : 'pos') +
      fkpi('المبيعات', finMoney(c.net), c.orders ? c.orders + ' أوردر · ' + pcs(c.units) : 'لسه مفيش') +
      fkpi('المصاريف', finMoney(c.costs), n.costs ? cntAr(n.costs, 'مصروف واحد', 'مصروفين', 'مصاريف', 'مصروف') : 'لسه مفيش') +
      fkpi('التعبئة', '<span class="money">' + c.packed + ' / ' + c.planned + '</span>', c.planned ? (c.packed === c.planned ? 'كله متعبّي' : 'فاضل ' + pcs(c.planned - c.packed)) : 'القايمة فاضية') + '</div>' +
    '<div class="ltabs" style="margin-top:18px">' + EV_TABS.map(([k, t]) => '<button class="' + (S.ev.tab === k ? 'on' : '') + '" data-evtab="' + k + '">' + t + (n[k] ? ' <span class="c">' + n[k] + '</span>' : '') + '</button>').join('') + '</div><div id="evBody"></div>';
  $('#evBack').onclick = () => go('events');
  $('#evEdit').onclick = () => openEventForm(e);
  $$('[data-evtab]', v).forEach(b => b.onclick = () => { S.ev.tab = b.dataset.evtab; evDraw(); });
  ({ prep: evPrep, sales: evSalesTab, costs: evCostsTab, count: evCountTab })[S.ev.tab]($('#evBody'), e, c);
}
const evThumb = (vid) => { const x = evVar(vid); return '<span class="pth" style="background-image:url(\'' + esc(x && shopImg(x.img, 120) || '') + '\')"></span>'; };
const evName = r => '<b dir="auto">' + esc(r.title) + '</b>' + (r.vt || r.variant_title ? '<span class="evvar" dir="auto">' + esc(r.vt || r.variant_title) + '</span>' : '');
const evStepper = (vid, n, where) => '<span class="stepq" dir="ltr"><button data-qd="-1" data-v="' + esc(vid) + '" aria-label="قلل"' + (n ? '' : ' disabled') + '>−</button><input id="' + where + esc(vid) + '" data-q="' + esc(vid) + '" inputmode="numeric" autocomplete="off" aria-label="الكمية" value="' + (n || 0) + '"><button data-qd="1" data-v="' + esc(vid) + '" aria-label="زوّد">+</button></span>';

/* ───────── TAB: PRODUCTS TO TAKE ───────── */
function evPrep(el, e) {
  const items = evItems(e.id), left = items.filter(i => !i.packed), show = S.ev.show;
  const list = show === 'todo' ? left : show === 'done' ? items.filter(i => i.packed) : items;
  const short = items.filter(i => { const l = evLeft(i.variant_id); return l != null && l <= 0; }).length;
  el.innerHTML = '<div class="toolbar"><input class="inp grow" id="evq" type="search" autocomplete="off" placeholder="ابحث بالاسم، اللون، المقاس أو الباركود…" aria-label="ضيف منتج" value="' + esc(S.ev.q) + '"><button class="btn" id="evScan">' + ic('camera') + ' سكان</button></div><div id="evRes"></div>' +
    (items.length ? '<div class="toolbar evbar"><div class="chips grow" style="padding:2px">' + [['', 'الكل', items.length], ['todo', 'لسه', left.length], ['done', 'متعبّي', items.length - left.length]].map(([k, t, n]) => '<button class="chip' + (show === k ? ' on' : '') + '" data-evshow="' + k + '">' + t + ' <span class="c">' + n + '</span></button>').join('') + '</div><button class="btn sm" id="evPrint">' + ic('printer') + ' ليبل الباركود</button></div>' +
      (short && !e.closed_at ? '<div class="alert info evalert">' + ic('alert') + ' ' + cntAr(short, 'منتج واحد', 'منتجين', 'منتجات', 'منتج') + ' مش هيفضل منه حاجة لأوردرات الموقع.</div>' : '') +
      (list.length ? '<div class="list">' + list.map(i => '<div class="evrow' + (i.packed ? ' done' : '') + '"><button class="chk' + (i.packed ? ' on' : '') + '" data-pack="' + i.id + '" aria-pressed="' + i.packed + '" aria-label="اتعبّى: ' + esc(i.title) + '">' + (i.packed ? ic('check', 14) : '') + '</button>' + evThumb(i.variant_id) + '<span class="grow evt">' + evName(i) + (e.closed_at ? '' : evLeftPill(i.variant_id)) + '</span>' + evStepper(i.variant_id, i.qty, 'il') + '<button class="xbtn" data-rm="' + i.id + '" aria-label="شيل من القايمة">' + ic('x') + '</button></div>').join('') + '</div>' : '<div class="empty">مفيش حاجة هنا</div>')
      : '<div class="empty">القايمة فاضية. ابحث عن منتج فوق أو اعمل سكان للباركود، وحدد الكمية.</div>');
  const q = $('#evq');
  const res = () => {
    const box = $('#evRes'), hits = evFind(latinDigits(S.ev.q)); if (!box) return;
    box.innerHTML = !S.ev.q.trim() ? '' : hits.length ? '<div class="list evres">' + hits.slice(0, 40).map(x => { const it = items.find(i => i.variant_id === x.id); return '<div class="evrow">' + evThumb(x.id) + '<span class="grow evt">' + evName(x) + '<span class="muted small">' + (x.stock == null ? '' : x.stock > 0 ? 'مخزون ' + x.stock : 'نفد من المخزون') + '</span></span>' + evStepper(x.id, it ? it.qty : 0, 'rs') + '</div>'; }).join('') + (hits.length > 40 ? '<div class="muted small pad">فيه ' + (hits.length - 40) + ' نتيجة كمان. اكتب كلمة زيادة.</div>' : '') + '</div>' : '<div class="empty" style="margin-bottom:14px">' + (S.products.length ? 'مفيش منتج بالاسم ده' : 'جاري تحميل المنتجات…') + '</div>';
    bindQty(box);
  };
  const cur = vid => { const it = S.ev.items.find(i => i.event_id === e.id && i.variant_id === vid); return it ? it.qty : 0; };
  const bindQty = root => {
    $$('[data-qd]', root).forEach(b => b.onclick = () => { evSetQty(e, b.dataset.v, cur(b.dataset.v) + +b.dataset.qd); evDraw(); });
    $$('[data-q]', root).forEach(i => { i.onfocus = () => i.select(); i.onchange = () => { evSetQty(e, i.dataset.q, toNum(i.value)); setTimeout(evDraw, 0); }; i.onkeydown = k => { if (k.key === 'Enter') i.blur(); }; });
  };
  q.oninput = () => { S.ev.q = q.value; debounce('evq', res, 120); };
  q.onkeydown = k => {          // a USB or Bluetooth scanner types the code and presses Enter
    if (k.key !== 'Enter') return; k.preventDefault(); clearTimeout(rt.evq); S.ev.q = q.value;
    const x = evByCode(q.value), hits = x ? [x] : evFind(latinDigits(q.value));
    if (hits.length === 1) { evSetQty(e, hits[0].id, cur(hits[0].id) + 1); toast(hits[0].title + ' +1', 1100); S.ev.q = ''; q.value = ''; evDraw(); } else res();
  };
  res(); bindQty($('#evBody'));
  $('#evScan').onclick = () => openScanner('ضيف بالسكان', x => { evSetQty(e, x.id, cur(x.id) + 1); evDraw(); return 'اتضاف: ' + x.title + (x.vt ? ' · ' + x.vt : ''); });
  $$('[data-evshow]', el).forEach(b => b.onclick = () => { S.ev.show = b.dataset.evshow; evDraw(); });
  $$('[data-pack]', el).forEach(b => b.onclick = () => { const it = items.find(i => i.id === b.dataset.pack); evPatchItem(it, { packed: !it.packed }, 150); evDraw(); });
  $$('[data-rm]', el).forEach(b => b.onclick = () => { const it = items.find(i => i.id === b.dataset.rm); if (confirm('تشيل «' + it.title + '» من القايمة؟')) evRemove(it); });
  if ($('#evPrint')) $('#evPrint').onclick = () => openLabels(items.map(i => ({ id: i.variant_id, title: i.title, vt: i.variant_title || '', n: i.qty })));
}

/* ───────── TAB: SALES ───────── */
function evOrderRow(o) {
  return '<button class="exrow" data-ord="' + esc(o.order_id) + '"><span class="grow"><b>' + esc((o.lines || []).map(l => l.title + (l.qty > 1 ? ' ×' + l.qty : '')).join('، ') || 'من غير منتجات') + '</b><span class="muted small"><bdi>' + esc(o.name) + '</bdi> · ' + fmtTime(o.placed_at) + ' · ' + esc(Object.keys(o.payments || {}).map(evPay).join(' + ') || 'من غير دفع') + (o.pinned ? ' · منقول بالإيد' : '') + '</span></span><span class="amt">' + finMoney(o.net) + '</span></button>';
}
function evSalesTab(el, e, c) {
  const os = evOrders(e.id), a = addDays(e.starts_on, -3), b = addDays(e.ends_on, 7);
  const near = S.ev.orders.filter(o => !o.cancelled && evOfOrder(o) !== e.id && evBizDay(o.placed_at) >= a && evBizDay(o.placed_at) <= b);
  el.innerHTML = '<div class="toolbar"><span class="grow muted small">' + (S.ev.syncErr ? '<span class="badc">' + esc(S.ev.syncErr) + '</span>' : 'من Shopify POS · ' + (e.sales_synced_at ? 'آخر تحديث ' + fmtTime(e.sales_synced_at) : 'لسه متسحبتش')) + '</span><button class="btn sm" id="evSync"' + (S.ev.syncing ? ' disabled' : '') + '>' + ic('repeat') + (S.ev.syncing ? ' جاري التحديث…' : ' تحديث') + '</button></div>' +
    (Object.keys(c.pays).length ? '<div class="evpays">' + Object.entries(c.pays).map(([k, n]) => '<span class="card"><span class="muted small">' + esc(k) + '</span>' + finMoney(n) + '</span>').join('') + '</div>' : '') +
    (os.length ? '<div class="list">' + os.map(evOrderRow).join('') + '</div>' : '<div class="empty">' + (evState(e).k === 'prep' ? 'المبيعات هتظهر هنا لوحدها من أول يوم في البازار.' : 'مفيش مبيعات POS في أيام البازار ده.') + '</div>') +
    (near.length ? '<details class="evnear"><summary>مبيعات POS قريبة مش محسوبة هنا <span class="muted small">' + near.length + '</span></summary><div class="list">' + near.map(evOrderRow).join('') + '</div></details>' : '');
  $('#evSync').onclick = () => evSyncSales(e);
  $$('[data-ord]', el).forEach(x => x.onclick = () => openPosOrder(x.dataset.ord));
}
function openPosOrder(id) {
  const o = S.ev.orders.find(x => x.order_id === id); if (!o) return;
  const cur = evOfOrder(o);
  sheet('<div class="sh"><b class="grow">أوردر <bdi>' + esc(o.name) + '</bdi></b><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button></div><div class="sb"><div class="muted small" style="margin:10px 0">' + fmtTime(o.placed_at) + '</div>' +
    '<div class="list">' + (o.lines || []).map(l => '<div class="evrow">' + evThumb(l.variant_id) + '<span class="grow evt">' + evName(l) + '</span><b dir="ltr">×' + l.qty + '</b></div>').join('') + '</div>' +
    '<div class="evsum"><div><span>الصافي</span>' + finMoney(o.net) + '</div>' + (+o.discounts ? '<div><span>الخصم</span>' + finMoney(o.discounts) + '</div>' : '') + Object.entries(o.payments || {}).map(([g, n]) => '<div><span>' + esc(evPay(g)) + '</span>' + finMoney(n) + '</div>').join('') + '</div>' +
    '<label class="lb" for="oEv">محسوب على</label><select class="inp" id="oEv"><option value="">مش تبع بازار</option>' + S.ev.events.map(e => '<option value="' + e.id + '"' + (e.id === cur ? ' selected' : '') + '>' + esc(e.name) + ' · ' + evDates(e) + '</option>').join('') + '</select>' +
    '</div><div class="sf"><button class="btn pri" id="oSave">حفظ</button>' + (o.pinned ? '<button class="btn" id="oAuto">رجّعه للتاريخ</button>' : '') + '</div>');
  $('#x').onclick = closeSheet;
  const save = async p => {
    $$('.sf .btn').forEach(b => b.disabled = true);
    const { error } = await sb.from('hq_pos_orders').update(p).eq('order_id', id);
    if (error) { console.error(error); $$('.sf .btn').forEach(b => b.disabled = false); return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
    Object.assign(o, p); closeSheet(); toast('تم الحفظ', 1100); renderAll();
  };
  $('#oSave').onclick = () => { const n = $('#oEv').value || null; n === cur ? closeSheet() : save({ event_id: n, pinned: true }); };
  if ($('#oAuto')) $('#oAuto').onclick = () => save({ event_id: null, pinned: false });
}

/* ───────── TAB: COSTS ───────── */
function evCostsTab(el, e, c) {
  const list = evCosts(e.id);
  el.innerHTML = '<div class="toolbar"><span class="grow muted small">كل مصروف هنا بيتسجل كمان في المصروفات وقائمة الدخل.</span><button class="btn pri sm" id="evCost">' + ic('plus') + ' مصروف</button></div>' +
    (list.length ? '<div class="list">' + list.map(x => '<button class="exrow" data-cost="' + x.id + '"><span class="grow"><b>' + esc((ECM[x.category] || ECM.misc).n) + '</b><span class="muted small">' + fmtShort(x.spent_on) + ' · ' + (PAY_METHODS[x.method] || '') + (x.vendor ? ' · ' + esc(x.vendor) : '') + (x.note ? ' · ' + esc(x.note) : '') + '</span></span><span class="amt">' + finMoney(x.amount) + '</span></button>').join('') + '</div>' : '<div class="empty">سجّل إيجار المكان والنقل وأي مصروف تاني عشان الربح يطلع صح.</div>');
  $('#evCost').onclick = () => openEventCost(e);
  $$('[data-cost]', el).forEach(b => b.onclick = () => openEventCost(e, list.find(x => x.id === b.dataset.cost)));
}
function openEventCost(e, x) {
  const r = x || { category: 'booth', method: 'cash', spent_on: today() };
  const cats = EV_COST_CATS.includes(r.category) ? EV_COST_CATS : [r.category].concat(EV_COST_CATS);
  sheet('<div class="sh"><b class="grow">' + (x ? 'تعديل مصروف' : 'مصروف جديد للبازار') + '</b><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button></div><div class="sb">' +
    '<label class="lb" for="cAmt">المبلغ (ج.م)</label><input class="inp num big" id="cAmt" inputmode="decimal" dir="ltr" autocomplete="off" value="' + (r.amount ? +r.amount : '') + '" placeholder="0">' +
    '<label class="lb" for="cCat">البند</label><select class="inp" id="cCat">' + cats.map(k => '<option value="' + esc(k) + '"' + (k === r.category ? ' selected' : '') + '>' + esc((ECM[k] || ECM.misc).n) + '</option>').join('') + '</select>' +
    '<div class="g2"><div><label class="lb" for="cDate">التاريخ</label><input class="inp" type="date" id="cDate" value="' + esc(r.spent_on) + '" max="' + today() + '"></div><div><label class="lb" for="cMeth">اتدفع بـ</label><select class="inp" id="cMeth">' + opts(PAY_METHODS, r.method) + '</select></div></div>' +
    '<label class="lb" for="cVen">الجهة</label><input class="inp" id="cVen" dir="auto" maxlength="120" value="' + esc(r.vendor || '') + '" placeholder="مثلًا: منظم البازار">' +
    '<label class="lb" for="cNote">ملاحظة</label><textarea class="inp" id="cNote" dir="auto" maxlength="500">' + esc(r.note || '') + '</textarea><div class="alert bad hidden" id="cErr" role="alert"></div>' +
    '</div><div class="sf"><button class="btn pri" id="cSave">' + (x ? 'حفظ' : 'إضافة') + '</button>' + (x ? '<button class="btn bad" id="cDel">' + ic('trash') + ' حذف</button>' : '') + '</div>');
  $('#x').onclick = closeSheet; setTimeout(() => $('#cAmt') && $('#cAmt').focus(), 80);
  const run = async (q, msg) => {
    $$('.sf .btn').forEach(b => b.disabled = true);
    const { error } = await q;
    if (error) { console.error(error); $$('.sf .btn').forEach(b => b.disabled = false); return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
    S.fin.loaded = false;                     // the finance pages read it again next time they open
    await loadEvents(true); closeSheet(); renderAll(); toast(msg, 1200);
  };
  $('#cSave').onclick = () => {
    const amount = Math.round(toNum($('#cAmt').value) * 100) / 100;
    if (!(amount > 0)) { $('#cErr').textContent = 'اكتب المبلغ'; $('#cErr').classList.remove('hidden'); $('#cAmt').focus(); return; }
    const d = { amount, category: $('#cCat').value, spent_on: $('#cDate').value || today(), method: $('#cMeth').value, vendor: $('#cVen').value.trim() || null, note: $('#cNote').value.trim() || null };
    if (x && x.method !== d.method) d.account_id = null;   // the account follows the payment method
    run(x ? sb.from('hq_fin_expenses').update(d).eq('id', x.id) : sb.from('hq_fin_expenses').insert(Object.assign(d, { event_id: e.id, created_by: S.me.id })), x ? 'تم الحفظ' : 'اتضاف المصروف');
  };
  if ($('#cDel')) $('#cDel').onclick = () => { if (confirm('حذف المصروف ده؟ هيتشال من المصروفات كمان.')) run(sb.from('hq_fin_expenses').delete().eq('id', x.id), 'اتحذف'); };
}

/* ───────── TAB: RETURN COUNT & RESULT ───────── */
function evCountTab(el, e, c) {
  const k = evCount(e), st = evState(e).k, open = !e.closed_at;
  const line = (n, val, cls) => '<div class="' + (cls || '') + '"><span>' + n + '</span>' + val + '</div>';
  const missN = k.missing.reduce((a, r) => a + r.miss, 0);
  const state = r => r.back == null ? (r.sold > r.taken ? '<span class="pill soon">اتباع أكتر من اللي اتاخد</span>' : r.expect ? '<span class="pill">المفروض يرجع ' + r.expect + '</span>' : '<span class="pill okp">اتباع كله</span>') :
    r.miss > 0 ? '<span class="pill late">ناقص ' + r.miss + '</span>' : r.miss < 0 ? '<span class="pill soon">زيادة ' + -r.miss + '</span>' : '<span class="pill okp">مظبوط</span>';
  el.innerHTML = '<div class="card pad evsum">' + line('المبيعات بعد الخصم والمرتجع', finMoney(c.net)) + line('تكلفة البضاعة اللي اتباعت', finMoney(-c.cogs)) + line('مصاريف البازار', finMoney(-c.costs)) + line('ربح البازار', finMoney(c.profit), 'tot') +
      (c.noCost ? '<p class="muted small">' + ic('alert', 14) + ' ' + pcs(c.noCost) + ' من غير تكلفة في Shopify، فالربح طالع أعلى من الحقيقي.</p>' : '') + '</div>' +
    '<h2 class="sec">جرد الراجع</h2>' +
    (k.missing.length ? '<div class="alert bad evalert">' + ic('alert') + ' ناقص ' + pcs(missN) + '. راجع لو اتباعت ومتسجلتش في POS.</div>' : '') +
    (k.rows.length ? (open ? '<div class="toolbar"><span class="grow muted small">اللي اتاخد ناقص اللي اتباع، قصاد اللي رجع فعلًا. الجرد مش بيغيّر مخزون Shopify.</span><button class="btn sm" id="evBack2">' + ic('camera') + ' سكان الراجع</button></div>' : '') +
      '<div class="list">' + k.rows.map(r => '<div class="evrow evcnt">' + evThumb(r.id) + '<span class="grow evt">' + evName(r) + '<span class="muted small">اتاخد ' + r.taken + ' · اتباع ' + r.sold + '</span>' + state(r) + '</span>' + (open ? '<label class="evback"><span class="muted small">رجع</span><input class="inp num" id="bk' + esc(r.id) + '" data-back="' + r.it.id + '" inputmode="numeric" dir="ltr" autocomplete="off" placeholder="—" value="' + (r.back == null ? '' : r.back) + '"></label>' : '<b>رجع ' + (r.back == null ? '—' : r.back) + '</b>') + '</div>').join('') + '</div>'
      : '<div class="empty">علّم على القطع اللي اتعبّت في «البضاعة» عشان تتجرد هنا.</div>') +
    (k.extra.length ? '<h2 class="sec">اتباع ومكانش في القايمة</h2><div class="list">' + k.extra.map(x => '<div class="evrow">' + evThumb(x.variant_id) + '<span class="grow evt">' + evName(x) + '</span><b dir="ltr">×' + x.qty + '</b></div>').join('') + '</div>' : '') +
    '<div class="evclose">' + (open ? (st === 'prep' ? '' : '<button class="btn pri" id="evClose">' + ic('check') + ' اقفل البازار</button>') : '<span class="muted small">اتقفل ' + fmtTime(e.closed_at) + '</span><button class="btn sm" id="evOpen">افتحه تاني</button>') + '</div>';
  $$('[data-back]', el).forEach(i => {
    i.onfocus = () => i.select(); i.onkeydown = x => { if (x.key === 'Enter') i.blur(); };
    i.onchange = () => { const it = S.ev.items.find(x => x.id === i.dataset.back), t = i.value.trim(); evPatchItem(it, { returned_qty: t === '' ? null : Math.min(9999, Math.max(0, Math.round(toNum(t)))) }, 150); setTimeout(evDraw, 0); };
  });
  if ($('#evBack2')) $('#evBack2').onclick = () => openScanner('سكان الراجع', x => {
    const it = S.ev.items.find(i => i.event_id === e.id && i.variant_id === x.id);
    if (!it || !it.packed) return { bad: true, t: x.title + ' مكانش ضمن اللي اتاخد' };
    evPatchItem(it, { returned_qty: (it.returned_qty || 0) + 1 }); evDraw();
    return 'رجع ' + it.returned_qty + ': ' + x.title + (x.vt ? ' · ' + x.vt : '');
  });
  const setClosed = async at => {
    const { error } = await sb.from('hq_events').update({ closed_at: at }).eq('id', e.id);
    if (error) { console.error(error); return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
    e.closed_at = at; renderAll(); toast(at ? 'اتقفل البازار' : 'اتفتح تاني', 1200);
  };
  if ($('#evClose')) $('#evClose').onclick = () => { if (confirm(k.todo.length ? 'فيه ' + cntAr(k.todo.length, 'منتج واحد لسه متجردش', 'منتجين لسه متجردوش', 'منتجات لسه متجردتش', 'منتج لسه متجردش') + '. تقفل البازار برضه؟' : 'تقفل البازار؟ تقدر تفتحه تاني.')) setClosed(new Date().toISOString()); };
  if ($('#evOpen')) $('#evOpen').onclick = () => setClosed(null);
}

/* ───────── EVENT FORM ───────── */
function openEventForm(e) {
  const r = e || { starts_on: today(), ends_on: today() };
  sheet('<div class="sh"><b class="grow">' + (e ? 'تعديل البازار' : 'بازار جديد') + '</b><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button></div><div class="sb">' +
    '<label class="lb" for="vName">الاسم</label><input class="inp" id="vName" dir="auto" maxlength="120" value="' + esc(r.name || '') + '" placeholder="مثلًا: بازار الشتا">' +
    '<label class="lb" for="vPlace">المكان</label><input class="inp" id="vPlace" dir="auto" maxlength="200" value="' + esc(r.place || '') + '">' +
    '<div class="g2"><div><label class="lb" for="vFrom">أول يوم</label><input class="inp" type="date" id="vFrom" value="' + esc(r.starts_on) + '"></div><div><label class="lb" for="vTo">آخر يوم</label><input class="inp" type="date" id="vTo" value="' + esc(r.ends_on) + '"></div></div>' +
    '<div class="muted small" style="margin-top:8px">مبيعات POS بتتحسب على البازار من أول يوم لحد ٦ الصبح بعد آخر يوم.</div>' +
    '<label class="lb" for="vNote">ملاحظات</label><textarea class="inp" id="vNote" dir="auto" maxlength="2000" placeholder="رقم المكان، ميعاد الفرش، رقم المنظم…">' + esc(r.note || '') + '</textarea><div class="alert bad hidden" id="vErr" role="alert"></div>' +
    '</div><div class="sf"><button class="btn pri" id="vSave">' + (e ? 'حفظ' : 'إضافة') + '</button>' + (e ? '<button class="btn bad" id="vDel">' + ic('trash') + ' حذف</button>' : '') + '</div>');
  $('#x').onclick = closeSheet; if (!e) setTimeout(() => $('#vName') && $('#vName').focus(), 80);
  let touched = !!e; $('#vTo').onchange = () => touched = true;
  $('#vFrom').onchange = () => { const f = $('#vFrom').value, t = $('#vTo'); if (f && (!touched || t.value < f)) t.value = f; };
  const err = m => { $('#vErr').textContent = m; $('#vErr').classList.remove('hidden'); };
  $('#vSave').onclick = async () => {
    const d = { name: $('#vName').value.trim(), place: $('#vPlace').value.trim() || null, starts_on: $('#vFrom').value, ends_on: $('#vTo').value, note: $('#vNote').value.trim() || null };
    if (!d.name) { $('#vName').focus(); return err('اكتب اسم البازار'); }
    if (!d.starts_on || !d.ends_on) return err('حدد أول يوم وآخر يوم');
    if (d.ends_on < d.starts_on) return err('آخر يوم لازم يكون بعد أول يوم');
    if (addDays(d.starts_on, 60) < d.ends_on) return err('أطول مدة للبازار ٦٠ يوم');
    $$('.sf .btn').forEach(b => b.disabled = true);
    const { data, error } = await (e ? sb.from('hq_events').update(d).eq('id', e.id) : sb.from('hq_events').insert(Object.assign(d, { created_by: S.me.id }))).select().single();
    if (error) { console.error(error); $$('.sf .btn').forEach(b => b.disabled = false); return err('لم يتم الحفظ — حاول مرة أخرى'); }
    if (e && (e.starts_on !== d.starts_on || e.ends_on !== d.ends_on)) S.ev._syncTry = {}, data.sales_synced_at = null;   // new days: read the sales again
    S.ev.events = S.ev.events.filter(x => x.id !== data.id).concat(data).sort((a, b) => b.starts_on.localeCompare(a.starts_on));
    closeSheet(); if (e) renderAll(); else { S.ev.tab = 'prep'; S.ev.q = ''; go('events', data.id); }
  };
  if ($('#vDel')) $('#vDel').onclick = async () => {
    const n = evCosts(e.id).length;
    if (!confirm('حذف «' + e.name + '» وقايمة البضاعة بتاعته؟' + (n ? ' مصاريفه (' + n + ') هتفضل في صفحة المصروفات.' : '') + ' المدير يقدر يرجّعه من السلة خلال ٣٠ يوم.')) return;
    const { error } = await sb.from('hq_events').delete().eq('id', e.id);
    if (error) { console.error(error); return toast('لم يتم الحذف — حاول مرة أخرى', 3000); }
    S.fin.loaded = false; closeSheet(); await loadEvents(true); go('events'); toast('اتحذف');
  };
}

/* ───────── CAMERA SCANNER ───────── */
function loadScanLib() {
  if (window.Html5Qrcode) return Promise.resolve();
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = SCAN_LIB.src; s.integrity = SCAN_LIB.sri; s.crossOrigin = 'anonymous'; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('scanner library')); }; document.head.appendChild(s); });
}
/* onHit(variant) returns the line to show, or { bad, t }. The same code counts again only after it leaves the camera for a moment. */
async function openScanner(title, onHit) {
  let cam = null, last = '', lastAt = 0, off = false;
  const root = document.createElement('div'); root.className = 'overlay stack'; root.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-label="' + title + '"><div class="sh"><b class="grow">' + title + '</b><button class="btn sm" data-x>تمام</button></div><div class="sb"><div id="scanBox" class="scanbox"></div><div class="scanmsg" role="status" aria-live="polite">جاري فتح الكاميرا…</div></div></div>';
  document.body.appendChild(root);
  const msg = $('.scanmsg', root), say = (t, bad) => { msg.textContent = t; msg.classList.toggle('badc', !!bad); };
  const close = async () => { off = true; document.removeEventListener('keydown', esc_, true); window.removeEventListener('hashchange', close); try { if (cam && cam.isScanning) await cam.stop(); } catch {} root.remove(); };
  const esc_ = k => { if (k.key === 'Escape') { k.stopPropagation(); close(); } };
  document.addEventListener('keydown', esc_, true); window.addEventListener('hashchange', close);
  $('[data-x]', root).onclick = close;
  try {
    await loadScanLib(); if (off) return;
    const F = window.Html5QrcodeSupportedFormats;
    cam = new Html5Qrcode('scanBox', { formatsToSupport: [F.CODE_128, F.EAN_13, F.EAN_8, F.UPC_A, F.CODE_39], verbose: false });
    await cam.start({ facingMode: 'environment' }, { fps: 12, qrbox: (w, h) => ({ width: Math.round(w * .88), height: Math.round(Math.min(h * .5, 170)) }) }, code => {
      const now = Date.now(), same = code === last && now - lastAt < 1500; last = code; lastAt = now; if (same) return;
      const x = evByCode(code), r = x ? onHit(x) : { bad: true, t: evCodeHits(code).length ? 'الباركود ' + code + ' على أكتر من لون أو مقاس. اختاره من البحث.' : 'الباركود ' + code + ' مش لأي منتج' };
      if (navigator.vibrate) navigator.vibrate(r.bad ? [60, 60, 60] : 60);
      say(r.t || r, r.bad);
    }, () => {});
    if (off) return close();
    say('وجّه الكاميرا على الباركود');
  } catch (x) { console.error('scanner', x); say(/NotAllowed|Permission/i.test(String(x)) ? 'اسمح للمتصفح يستخدم الكاميرا وجرب تاني' : 'الكاميرا مش شغالة. اكتب الباركود في خانة البحث.', true); }
}

/* ───────── BARCODE LABELS ───────── */
const C128 = '212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232'.match(/\d{6}/g);
/* Code 128: pairs of digits (set C) when the code is an even run of digits, plain characters (set B) otherwise. Returns bar widths, or null. */
function code128(text) {
  if (!/^[\x20-\x7e]{1,40}$/.test(text)) return null;
  const digits = /^(\d\d)+$/.test(text);
  const vals = digits ? [105, ...text.match(/\d\d/g).map(Number)] : [104, ...[...text].map(c => c.charCodeAt(0) - 32)];
  vals.push(vals.reduce((a, v, i) => a + v * (i || 1), 0) % 103);
  return vals.map(v => C128[v]).join('') + '2331112';
}
/* Bars as [start, width] in modules, the total width in modules, and the width of one module in mm. */
function barGeo(text) {
  const widths = code128(text); if (!widths) return null;
  let x = 10; const bars = [];
  [...widths].forEach((w, i) => { if (i % 2 === 0) bars.push([x, +w]); x += +w; }); x += 10;   // 10 modules of white on each side
  return { bars, n: x, mm: [.375, .25, .2].find(m => x * m <= 46) || 46 / x };                  // whole printer dots at 203 dpi, so the bars stay sharp
}
function barcodeSvg(text) {
  const g = barGeo(text); if (!g) return '';
  return '<svg class="lbbars" style="width:' + (g.n * g.mm).toFixed(3) + 'mm" viewBox="0 0 ' + g.n + ' 10" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="' + g.bars.map(([x, w]) => 'M' + x + ' 0h' + w + 'v10h-' + w + 'z').join('') + '"/></svg>';
}
function labelHtml(r) {
  const long = r.title.length > 34 ? ' xs' : r.title.length > 22 ? ' s' : '';
  return '<div class="lbl"><div class="lbtext"><b class="' + long + '" dir="auto">' + esc(r.title) + '</b>' + (r.vt ? '<span dir="auto">' + esc(r.vt) + '</span>' : '') + '</div><div class="lbcode">' + barcodeSvg(r.code) + '<i>' + esc(r.code) + '</i></div></div>';
}
/* Variants that got a new barcode on 2026-12-22 because they shared one: their old stickers scan as another variant.
   One sticker per piece in stock. Once they are all relabelled, delete this list and its button goes away. */
const RELABEL = ['44352154828851', '44410037338163', '44352154763315', '44352154796083', '44410037436467', '44410037403699', '44410037469235',
  '44438153625651', '44438153658419', '44437939191859', '44331635933235', '44525969637427', '44525969571891', '44525969604659'];
const relabelRows = () => RELABEL.map(evVar).filter(x => x && x.code && x.stock > 0).map(x => ({ id: x.id, title: x.title, vt: x.vt, n: x.stock }));
function openLabels(lines, pick) {
  const rows = lines.map(l => Object.assign({}, l)); let busy = false, q = '', open = '', last = null;
  const code = r => { const x = evVar(r.id); return x ? x.code : ''; };
  const ready = () => rows.filter(r => r.n > 0 && code128(code(r)));
  sheet('<div class="sh"><b class="grow">ليبل الباركود <span class="muted small" dir="ltr">' + LABEL.w + ' × ' + LABEL.h + ' mm</span></b><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button></div><div class="sb">' +
    (pick ? '<input class="inp" id="lq" type="search" autocomplete="off" placeholder="ابحث عن منتج تطبعله ليبل…" aria-label="ابحث عن منتج" style="margin-top:12px"><div id="lres"></div>' : '') + '<div id="lbody"></div></div><div class="sf"><button class="btn pri" id="lPrint"></button>' + (labelShare() ? '' : '<button class="btn" id="lPdf">' + ic('download') + ' PDF</button>') + '</div>', { wide: true });
  $('#x').onclick = closeSheet;
  const total = () => { const n = ready().reduce((a, r) => a + r.n, 0), b = $('#lPrint'); b.disabled = !n; if ($('#lPdf')) $('#lPdf').disabled = !n; b.innerHTML = ic('printer') + ' ' + (n ? 'اطبع ' + cntAr(n, 'ليبل واحد', '2 ليبل', 'ليبل', 'ليبل') : 'مفيش ليبل للطباعة'); };
  const draw = () => {
    const body = $('#lbody'); if (!body) return;
    const none = rows.filter(r => evVar(r.id) && evVar(r.id).known && !code(r)), first = ready().find(r => r.id === last) || ready()[0], loading = rows.some(r => evVar(r.id) && !evVar(r.id).known);
    body.innerHTML = (first ? '<div class="lbprev" aria-label="شكل الليبل">' + labelHtml(Object.assign({}, first, { code: code(first) })) + '</div>' : '') +
      (loading ? '<div class="alert info">جاري تحميل الباركود من Shopify…</div>' : '') +
      (none.length ? '<div class="alert info row wrap"><span class="grow">' + cntAr(none.length, 'منتج واحد', 'منتجين', 'منتجات', 'منتج') + ' من غير باركود. نعمل باركود ونحفظه في Shopify؟</span><button class="btn sm pri" id="lMake"' + (busy ? ' disabled' : '') + '>' + (busy ? 'جاري الحفظ…' : 'اعمل باركود') + '</button></div>' : '') +
      (rows.length ? (pick ? '<h2 class="sec">هيتطبع</h2>' : '') + '<div class="list" style="margin-top:12px">' + rows.map((r, i) => {
        const c = code(r), dup = c && evVariants().codes[c].length > 1;
        return '<div class="evrow">' + evThumb(r.id) + '<span class="grow evt">' + evName(r) + (c ? '<span class="muted small" dir="ltr">' + esc(c) + '</span>' : '<span class="pill soon">' + (evVar(r.id) ? 'من غير باركود' : 'المنتج مش في الكتالوج') + '</span>') + (dup ? '<span class="pill late">نفس الباركود على منتج تاني</span>' : '') + '</span><label class="evback"><span class="muted small">عدد</span><input class="inp num" data-ln="' + i + '" inputmode="numeric" dir="ltr" autocomplete="off" value="' + r.n + '"></label>' + (pick ? '<button class="xbtn" data-lrm="' + i + '" aria-label="شيل">' + ic('x') + '</button>' : '') + '</div>';
      }).join('') + '</div>' : '<div class="empty" style="margin-top:12px">ابحث عن المنتج، وبعدها حدد العدد قدام كل لون ومقاس.</div>') +
      '<p class="muted small">' + (labelShare() ? 'هتفتح قايمة المشاركة: اختار Print للطباعة أو Save to Files عشان تحفظ PDF. ' : 'لو شاشة الطباعة مفتحتش، نزّل الـ PDF واطبعه. ') + 'مقاس الورق ' + LABEL.w + ' × ' + LABEL.h + ' مم، من غير هوامش، والمقياس 100%. اطبع ليبل واحد وجرب السكان الأول.</p>';
    $$('[data-ln]', body).forEach(inp => { inp.onfocus = () => inp.select(); inp.oninput = () => { rows[+inp.dataset.ln].n = Math.min(999, Math.max(0, Math.round(toNum(inp.value)))); total(); }; inp.onchange = () => { const r = rows[+inp.dataset.ln]; if (pick) setN(r.id, r.n); }; });
    $$('[data-lrm]', body).forEach(b => b.onclick = () => setN(rows[+b.dataset.lrm].id, 0));
    if ($('#lMake')) $('#lMake').onclick = async () => {
      busy = true; draw();
      try {
        let bad = 0;
        for (let i = 0; i < none.length; i += 50) {
          const { data, error } = await sb.functions.invoke('events-shopify', { body: { action: 'barcodes', variant_ids: none.slice(i, i + 50).map(r => r.id) } });
          if (error || (data && data.error)) throw new Error((data && data.error) || error.message);
          bad += data.failed.length;
        }
        await loadProducts();
        toast(bad ? 'فيه ' + bad + ' منتج متعملهمش باركود — حاول تاني' : 'اتعمل الباركود واتحفظ في Shopify', 3000);
      } catch (x) { console.error('barcodes', x); toast(EV_ERR[x.message] || 'تعذر حفظ الباركود — حاول تاني', 4000); }
      busy = false; draw();
    };
    total();
  };
  const nOf = id => { const r = rows.find(y => y.id === id); return r ? r.n : 0; };
  const setN = (id, n) => {
    n = Math.min(999, Math.max(0, Math.round(n) || 0));
    const at = rows.findIndex(y => y.id === id);
    if (!n) { if (at >= 0) rows.splice(at, 1); }
    else if (at >= 0) rows[at].n = n;
    else { const x = evVar(id); rows.unshift({ id: x.id, title: x.title, vt: x.vt, n }); }
    if (n) last = id;
    res(); draw();
  };
  /* Product first, then every colour and size of it with its own count, so nothing is ever chosen for you. */
  const res = () => {
    const box = $('#lres'); if (!box) return;
    const groups = [];
    evFind(latinDigits(q)).forEach(x => { const g = groups.find(y => y.pid === x.pid); if (g) g.vs.push(x); else groups.push({ pid: x.pid, title: x.title, vs: [x] }); });
    const st = box.firstElementChild ? box.firstElementChild.scrollTop : 0;
    const line = (x, one) => '<div class="evrow evsub">' + (one ? evThumb(x.id) : '') + '<span class="grow evt">' + (one ? evName(x) : '<b class="evvar" dir="auto">' + esc(x.vt || x.title) + '</b>') + '<span class="muted small"><bdi>' + esc(x.code || 'من غير باركود') + '</bdi>' + (x.stock == null ? '' : ' · مخزون ' + x.stock) + '</span></span>' + evStepper(x.id, nOf(x.id), 'lv') + '</div>';
    const group = g => {
      if (g.vs.length === 1) return line(g.vs[0], true);
      const on = groups.length === 1 || open === g.pid, picked = g.vs.reduce((a, x) => a + nOf(x.id), 0);
      return '<button class="evrow evprod" data-lopen="' + esc(g.pid) + '" aria-expanded="' + on + '">' + evThumb(g.vs[0].id) + '<span class="grow evt"><b dir="auto">' + esc(g.title) + '</b><span class="muted small">' + (on ? 'حدد العدد قدام اللون والمقاس' : 'اضغط واختار من ' + g.vs.length + ' لون / مقاس') + '</span></span>' + (picked ? '<span class="pill okp">' + picked + '</span>' : '') + '</button>' + (on ? g.vs.map(x => line(x)).join('') : '');
    };
    box.innerHTML = !q.trim() ? '' : !groups.length ? '<div class="pad muted small">' + (S.products.length ? 'مفيش منتج بالاسم ده' : 'جاري تحميل المنتجات…') + '</div>' : '<div class="list evres">' + groups.slice(0, 40).map(group).join('') + (groups.length > 40 ? '<div class="muted small pad">فيه منتجات كمان. اكتب كلمة زيادة.</div>' : '') + '</div>';
    if (box.firstElementChild) box.firstElementChild.scrollTop = st;
    $$('[data-lopen]', box).forEach(b => b.onclick = () => { open = open === b.dataset.lopen ? '' : b.dataset.lopen; res(); });
    $$('[data-qd]', box).forEach(b => b.onclick = () => setN(b.dataset.v, nOf(b.dataset.v) + +b.dataset.qd));
    $$('[data-q]', box).forEach(i => { i.onfocus = () => i.select(); i.onchange = () => setN(i.dataset.q, toNum(i.value)); i.onkeydown = k => { if (k.key === 'Enter') i.blur(); }; });
  };
  if (pick) $('#lq').oninput = () => { q = $('#lq').value; debounce('lq', res, 120); };
  const out = () => ready().map(r => Object.assign({}, r, { code: code(r) }));
  $('#lPrint').onclick = () => labelShare() ? shareLabels(out()) : printLabels(out());
  if ($('#lPdf')) $('#lPdf').onclick = () => saveLabels(labelPdf(out()));
  draw();
  if (!evVariants().list.length || evVariants().list.some(v => !v.known)) (async () => { while (S._prodSyncing) await new Promise(r => setTimeout(r, 400)); if (evVariants().list.some(v => !v.known)) await syncProducts(true); draw(); })();
}
/* A real PDF, one 79 x 26 mm page per sticker. Bars are drawn as shapes so they stay sharp; the text is a picture, so any language works.
   Built without waiting for anything: phones only open the share menu straight from the tap. */
function labelPdf(rows) {
  const PX = 20, K = 72 / 25.4, W = LABEL.w, H = LABEL.h, font = getComputedStyle(document.body).fontFamily;
  const cv = document.createElement('canvas'); cv.width = W * PX; cv.height = H * PX; const c = cv.getContext('2d');
  const objs = ['', '']; const add = o => objs.push(o);   // push returns the object's number. 1 = catalog, 2 = page list, filled at the end
  const pages = [], f = n => +n.toFixed(4);
  rows.forEach(r => {
    const g = barGeo(r.code); if (!g) return;
    const bw = g.n * g.mm, bx = W - 1 - bw, tw = bx - 1 - 3;       // mm: bars on the right, text in what is left
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = '#000'; c.textBaseline = 'middle';
    const wrap = (t, size, weight) => {
      c.font = weight + ' ' + size * PX + 'px ' + font; const out = []; let l = '';
      String(t).split(/\s+/).forEach(w => { const n = l ? l + ' ' + w : w; if (l && c.measureText(n).width > tw * PX) { out.push(l); l = w; } else l = n; });
      if (l) out.push(l); return out;
    };
    let a, b, st = 4, sv = 3.3, h;
    for (; ; st -= .25, sv = Math.min(sv, st)) {
      a = wrap(r.title, st, 700); const wa = Math.max(...a.map(x => c.measureText(x).width)); b = r.vt ? wrap(r.vt, sv, 600) : [];
      const wb = b.length ? Math.max(...b.map(x => c.measureText(x).width)) : 0;
      h = a.length * st * 1.2 + (b.length ? 1 + b.length * sv * 1.25 : 0);
      if ((h <= H - 4 && Math.max(wa, wb) <= tw * PX) || st <= 2) break;
    }
    let y = (H - h) / 2; c.textAlign = 'left';
    c.font = '700 ' + st * PX + 'px ' + font; a.forEach(t => { c.fillText(t, 3 * PX, (y + st * .6) * PX, tw * PX); y += st * 1.2; }); y += 1;
    c.font = '600 ' + sv * PX + 'px ' + font; b.forEach(t => { c.fillText(t, 3 * PX, (y + sv * .625) * PX, tw * PX); y += sv * 1.25; });
    c.textAlign = 'center'; c.font = '600 ' + 3.2 * PX + 'px ' + font; c.fillText([...r.code].join('\u200a'), (bx + bw / 2) * PX, 21.4 * PX, bw * PX);
    const jpg = atob(cv.toDataURL('image/jpeg', .92).split(',')[1]);
    const img = add('<</Type/XObject/Subtype/Image/Width ' + cv.width + '/Height ' + cv.height + '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ' + jpg.length + '>>\nstream\n' + jpg + '\nendstream');
    const draw = 'q ' + f(W * K) + ' 0 0 ' + f(H * K) + ' 0 0 cm /I Do Q 0 g ' + g.bars.map(([x, w]) => [f((bx + x * g.mm) * K), f((H - 3 - 16) * K), f(w * g.mm * K), f(16 * K), 're'].join(' ')).join(' ') + ' f';
    const body = add('<</Length ' + draw.length + '>>\nstream\n' + draw + '\nendstream');
    for (let i = 0; i < r.n; i++) pages.push(add('<</Type/Page/Parent 2 0 R/MediaBox[0 0 ' + f(W * K) + ' ' + f(H * K) + ']/Resources<</XObject<</I ' + img + ' 0 R>>>>/Contents ' + body + ' 0 R>>'));
  });
  objs[0] = '<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</PrintScaling/None>>>>';
  objs[1] = '<</Type/Pages/Count ' + pages.length + '/Kids[' + pages.map(p => p + ' 0 R').join(' ') + ']>>';
  let d = '%PDF-1.4\n'; const at = objs.map((o, i) => { const n = d.length; d += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; return n; }), x = d.length;
  d += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<</Size ' + (objs.length + 1) + '/Root 1 0 R>>\nstartxref\n' + x + '\n%%EOF';
  const u8 = new Uint8Array(d.length); for (let i = 0; i < d.length; i++) u8[i] = d.charCodeAt(i);
  return new File([u8], 'muhra-labels-' + today() + '.pdf', { type: 'application/pdf' });
}
/* Phones and tablets: the browser's own print command does nothing in the home-screen app, so the PDF goes to the share menu. */
function labelShare() {
  try { return matchMedia('(pointer:coarse)').matches && !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; }
}
function saveLabels(file) {
  const a = document.createElement('a'), u = URL.createObjectURL(file); a.href = u; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60e3);
}
async function shareLabels(rows) {
  const file = labelPdf(rows);
  try { await navigator.share({ files: [file] }); }
  catch (x) { if (x.name === 'AbortError') return; console.error('share labels', x); saveLabels(file); }
}
/* The labels are printed from this page with everything else hidden: one page per sticker. */
function printLabels(rows) {
  clearLabels();
  const box = document.createElement('div'); box.id = 'labelRoot'; box.dir = 'ltr';
  box.innerHTML = rows.map(r => labelHtml(r).repeat(r.n)).join('');
  const st = document.createElement('style'); st.id = 'labelPage'; st.textContent = '@page{size:' + LABEL.w + 'mm ' + LABEL.h + 'mm;margin:0}';
  document.head.appendChild(st); document.body.appendChild(box); document.body.classList.add('print-labels');
  window.print();
}
function clearLabels() { ['labelRoot', 'labelPage'].forEach(i => { const x = document.getElementById(i); if (x) x.remove(); }); document.body.classList.remove('print-labels'); }
window.addEventListener('afterprint', () => setTimeout(clearLabels, 500));

VIEWS.events = viewEvents;
GUIDES.events = () => {
  if (!S.ev.loaded || S.ev.error) return null;
  const tab = (e, t) => () => { S.ev.tab = t; S.ev.show = ''; if (S.routeArg === e.id) evDraw(); else go('events', e.id); };
  const cur = evCur(), es = cur ? [cur] : S.ev.events.filter(e => !e.closed_at).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  for (const e of es) {
    const s = evState(e).k, items = evItems(e.id), left = items.filter(i => !i.packed);
    if (s === 'count') { const k = evCount(e); return k.todo.length ? { ic: 'tasks', t: '«' + e.name + '» خلص ومستني الجرد', s: cntAr(k.todo.length, 'منتج واحد لسه', 'منتجين لسه', 'منتجات لسه', 'منتج لسه') + ' متعدّش.', btn: 'ابدأ الجرد', run: tab(e, 'count') } : { ic: 'check', t: '«' + e.name + '» جاهز يتقفل', s: 'راجع الربح والنواقص وبعدها اقفله.', btn: 'شوف الملخص', run: tab(e, 'count') }; }
    if (s === 'live') return { ic: 'bag', t: '«' + e.name + '» شغال دلوقتي', s: 'سجّل كل بيعة على Shopify POS وقتها، واختار طريقة الدفع الصح.', btn: 'شوف المبيعات', run: tab(e, 'sales') };
    if (s === 'prep') { const d = dayDiff(e.starts_on), w = d <= 0 ? 'النهارده' : d === 1 ? 'بكرة' : 'بعد ' + daysAr(d);
      if (!items.length) return { ic: 'list', t: '«' + e.name + '» ' + w, s: 'لسه محددتش البضاعة اللي هتاخدها.', btn: 'حدد البضاعة', run: tab(e, 'prep') };
      if (left.length) return { ic: 'bag', t: '«' + e.name + '» ' + w, s: 'فاضل ' + pcs(sumBy(left, 'qty')) + ' متعبّتش.', btn: 'كمّل التعبئة', run: () => { tab(e, 'prep')(); S.ev.show = 'todo'; evDraw(); } };
      return { ic: 'check', t: 'بضاعة «' + e.name + '» كلها متعبّية', s: 'البازار ' + w + '.' }; }
  }
  return cur ? null : { ic: 'cal', t: 'عندك بازار جاي؟', s: 'ضيفه وابدأ قايمة البضاعة من دلوقتي.', btn: 'بازار جديد', run: () => openEventForm() };
};
