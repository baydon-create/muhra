'use strict';
/* Finance (admins only): sales by channel, expenses, payroll and the profit & loss statement.
   Categories, channels and health checks are set up for a fashion brand that sells online:
   fabric and workshop costs, COD fees, returns, ads, shoots and influencers.
   Tables: hq_fin_sales, hq_fin_expenses, hq_fin_employees, hq_fin_payroll, hq_fin_settings
   (supabase/migrations/20261208_hq_finance.sql). */

/* ───────── CATALOG ───────── */
const FIN_GROUPS = { cogs: 'إنتاج ومشتريات بضاعة (مخزون)', fulfil: 'الشحن والتغليف والمرتجعات', marketing: 'التسويق والمحتوى', ops: 'التشغيل والمصاريف العامة' };
const EXP_CATS = [
  { k: 'fabric', n: 'أقمشة وخامات', g: 'cogs' },
  { k: 'cmt', n: 'خياطة وتصنيع (الورشة)', g: 'cogs' },
  { k: 'trims', n: 'إكسسوارات وتشطيب (زراير، سوست، ليبلز)', g: 'cogs' },
  { k: 'print', n: 'طباعة وتطريز', g: 'cogs' },
  { k: 'stock', n: 'شراء بضاعة جاهزة', g: 'cogs' },
  { k: 'samples', n: 'عينات وباترونات', g: 'ops' },
  { k: 'packaging', n: 'تغليف وشنط وكروت شكر', g: 'fulfil' },
  { k: 'shipping', n: 'شركة الشحن (توصيل الأوردرات)', g: 'fulfil' },
  { k: 'cod', n: 'رسوم التحصيل (COD)', g: 'fulfil' },
  { k: 'returns_ship', n: 'شحن المرتجعات والاستبدال', g: 'fulfil' },
  { k: 'meta_ads', n: 'إعلانات ميتا (فيسبوك وإنستجرام)', g: 'marketing' },
  { k: 'tiktok_ads', n: 'إعلانات تيك توك', g: 'marketing' },
  { k: 'influencers', n: 'إنفلونسرز و UGC', g: 'marketing' },
  { k: 'shoots', n: 'تصوير وموديلز وستايلنج', g: 'marketing' },
  { k: 'gifting', n: 'هدايا و PR', g: 'marketing' },
  { k: 'rent', n: 'إيجار (ورشة / مخزن / ستور)', g: 'ops' },
  { k: 'utilities', n: 'كهرباء ومياه وإنترنت', g: 'ops' },
  { k: 'software', n: 'اشتراكات وتطبيقات (Shopify وغيره)', g: 'ops' },
  { k: 'gateway', n: 'عمولات بوابات الدفع', g: 'ops' },
  { k: 'equipment', n: 'معدات وأجهزة', g: 'ops' },
  { k: 'transport', n: 'مواصلات ومشاوير', g: 'ops' },
  { k: 'legal', n: 'محاسب ورسوم حكومية (من غير ضريبة الدخل)', g: 'ops' },
  { k: 'misc', n: 'متنوع', g: 'ops' }
];
const ECM = Object.fromEntries(EXP_CATS.map(c => [c.k, c]));
const QUICK_CATS = ['fabric', 'cmt', 'meta_ads', 'shipping', 'packaging', 'shoots'];
const AD_CATS = ['meta_ads', 'tiktok_ads'];
const CHANNELS = { web: 'الموقع (Shopify)', social: 'إنستجرام / واتساب', popup: 'معارض وبوب أب', wholesale: 'جملة', other: 'أخرى' };
const PAY_METHODS = { cash: 'كاش', bank: 'تحويل بنكي', instapay: 'InstaPay', wallet: 'محفظة (فودافون كاش)', card: 'كارت' };
const EMPLOY = { full: 'دوام كامل', part: 'دوام جزئي', free: 'فريلانس / بالقطعة' };
const PAY_ST = { draft: 'مسودة', approved: 'معتمد', paid: 'اتصرف' };
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const FIN_ROUTES = ['finance', 'expenses', 'payroll'];

/* ───────── HELPERS ───────── */
const thisYm = () => today().slice(0, 7);
/* The books start here (settings): earlier months are not shown or counted. */
const finStart = () => String((S.fin && S.fin.cfg && S.fin.cfg.start_month) || '2026-11-01').slice(0, 7);
const ymOf = d => String(d || '').slice(0, 7);
const ymAdd = (ym, n) => { let y = +ym.slice(0, 4), m = +ym.slice(5) + n; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1; return y + '-' + pad(m); };
const ymName = ym => AR_MONTHS[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
/* Numbers typed with Arabic or Latin digits, with or without thousands separators. */
const toNum = v => { const s = String(v == null ? '' : v).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/[−–]/g, '-').replace(/[,،\s]/g, '').replace(/[^\d.\-]/g, ''); const n = parseFloat(s); return isFinite(n) ? n : 0; };
const plain = n => Math.round(Number(n) || 0).toLocaleString('en-US');
/* Money for screens: accounting style, a loss in brackets. */
const finMoney = (n, cur = true) => { n = Math.round(Number(n) || 0); const s = Math.abs(n).toLocaleString('en-US'); return '<span class="money' + (n < 0 ? ' neg' : '') + '">' + (n < 0 ? '(' + s + ')' : s) + (cur ? '<small> ج.م</small>' : '') + '</span>'; };
const fmtPct = v => v == null || !isFinite(v) ? '—' : '\u2066' + (Math.round(v * 10) / 10) + '%\u2069';   // isolated so the % stays on the right side in Arabic text
const sumBy = (arr, k) => arr.reduce((a, r) => a + (Number(r[k]) || 0), 0);
function payCalc(r) {
  const base = +r.base || 0, absence = Math.round(base / 30 * (+r.absence_days || 0));
  const earn = base + (+r.allowances || 0) + (+r.overtime || 0) + (+r.commission || 0) + (+r.bonus || 0);
  const cost = earn - (+r.deductions || 0) - absence;
  return { earn, absence, cost, net: cost - (+r.advances || 0) };
}
function csvDownload(name, rows) {
  const q = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const blob = new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function catOptions(sel) {
  return Object.entries(FIN_GROUPS).map(([g, gn]) => '<optgroup label="' + gn + '">' + EXP_CATS.filter(c => c.g === g).map(c => '<option value="' + c.k + '"' + (sel === c.k ? ' selected' : '') + '>' + c.n + '</option>').join('') + '</optgroup>').join('');
}
const opts = (obj, sel) => Object.entries(obj).map(([k, n]) => '<option value="' + k + '"' + (sel === k ? ' selected' : '') + '>' + n + '</option>').join('');
const numInp = (id, val, ph) => '<input class="inp num" id="' + id + '" inputmode="decimal" dir="ltr" autocomplete="off" value="' + (val ? esc(val) : '') + '" placeholder="' + (ph || '0') + '">';

/* ───────── DATA ───────── */
S.fin = { loaded: false, loading: null, missing: false, error: false, sales: [], exp: [], emps: [], pay: [], accts: [], cash: [], cashMissing: false, cfg: { tax_rate: 22.5, budgets: {} }, ym: today().slice(0, 7), period: 'm', grp: '', q: '' };
/* Supabase returns at most 1000 rows per call, whatever limit is asked for: read long tables in pages.
   build() must sort by something unique (id last), or rows could repeat or go missing between pages. */
async function finPages(build) {
  const out = [];
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) return { error };
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return { data: out };
}
function loadFin(force) {
  if (S.fin.loading) return S.fin.loading;
  if (S.fin.loaded && !force) return Promise.resolve();
  S.fin.loading = (async () => {
    const r = await Promise.all([
      finPages(() => sb.from('hq_fin_sales').select('*').order('month', { ascending: false }).order('id')),
      finPages(() => sb.from('hq_fin_expenses').select('*').order('spent_on', { ascending: false }).order('created_at', { ascending: false }).order('id')),
      sb.from('hq_fin_employees').select('*').order('created_at'),
      finPages(() => sb.from('hq_fin_payroll').select('*').order('period', { ascending: false }).order('id')),
      sb.from('hq_fin_settings').select('*').eq('id', 1).maybeSingle(),
      sb.from('hq_fin_accounts').select('*').order('sort'),
      typeof loadCash === 'function' ? loadCash() : Promise.resolve({ data: [] })
    ]);
    const cashErr = r[5].error || r[6].error;   // cash flow tables are optional for the other pages
    if (cashErr) console.warn('cash flow load', cashErr);
    S.fin.cashMissing = !!cashErr; S.fin.accts = cashErr ? [] : r[5].data || []; S.fin.cash = cashErr ? [] : r[6].data || [];
    const bad = r.slice(0, 5).find(x => x.error);
    S.fin.loaded = true; S.fin.loading = null;
    if (bad) {
      const e = bad.error || {};
      S.fin.missing = /42P01|PGRST205|does not exist|schema cache/i.test((e.code || '') + ' ' + (e.message || ''));
      S.fin.error = !S.fin.missing; console.warn('finance load', e); return;
    }
    S.fin.missing = false; S.fin.error = false;
    [S.fin.sales, S.fin.exp, S.fin.emps, S.fin.pay] = r.slice(0, 4).map(x => x.data || []);
    S.fin.cfg = Object.assign({ tax_rate: 22.5, budgets: {} }, r[4].data || {});
    if (S.fin.ym < finStart()) S.fin.ym = finStart();
  })();
  return S.fin.loading;
}
async function finSave(q, okMsg) {
  const { error } = await q;
  if (error) { console.error(error); toast('لم يتم الحفظ — حاول مرة أخرى', 3000); return false; }
  await loadFin(true); renderAll(); if (okMsg) toast(okMsg, 1200);
  return true;
}
/* Shopify sync: the shopify-sales edge function writes source='shopify' rows. It also runs hourly by cron. */
function shopifyMonths(ym) { const now = today().slice(0, 7), set = new Set([now, ymAdd(now, -1)]); if (ym && ym <= now) set.add(ym); return [...set]; }
async function syncShopify(opts) {
  opts = opts || {};
  if (S.fin.syncing) return false;
  S.fin.syncing = true; if (!opts.quiet) renderAll();
  let ok = false;
  try {
    const body = opts.backfill ? { backfill: opts.backfill } : { months: opts.months || shopifyMonths(S.fin.ym) };
    const { data, error } = await sb.functions.invoke('shopify-sales', { body });
    if (error || (data && data.error)) { console.warn('shopify sync', error || data.error); if (!opts.quiet) toast('مزامنة Shopify فشلت — هنحاول تاني تلقائي', 3000); }
    else { ok = true; if (!opts.quiet) toast('اتحدثت مبيعات Shopify', 1200); }
  } catch (e) { console.warn('shopify sync', e); if (!opts.quiet) toast('مزامنة Shopify فشلت', 3000); }
  S.fin.syncing = false; S.fin.autoSynced = true;
  await loadFin(true); renderAll();
  return ok;
}
/* Once per session: refresh if the last sync is older than 30 minutes. */
function autoSyncShopify() {
  const f = S.fin;
  if (f.autoSynced || f.syncing || !f.loaded || f.missing || f.error || !isAdmin()) return;
  f.autoSynced = true;
  const last = f.cfg.shopify_synced_at ? Date.parse(f.cfg.shopify_synced_at) : 0;
  if (Date.now() - last > 30 * 60 * 1000) syncShopify({ quiet: true });
}
function shopifyStatus() {
  const f = S.fin, cfg = f.cfg;
  const when = cfg.shopify_synced_at ? 'آخر مزامنة ' + fmtTime(cfg.shopify_synced_at) : 'لسه متزامنش';
  const err = cfg.shopify_error ? ' <span class="neg">· آخر محاولة فشلت</span>' : '';
  const note = cfg.shopify_note ? ' <span class="muted">· ' + esc(cfg.shopify_note) + '</span>' : '';
  return '<div class="fin-sync noprint" role="status">' + ic('bag') + '<span class="grow">مبيعات Shopify بتتسحب تلقائي كل ساعة · ' + when + err + note + '</span>' +
    '<button class="btn sm ghost" id="plSync"' + (f.syncing ? ' disabled aria-busy="true"' : '') + '>' + ic('repeat') + (f.syncing ? ' جاري المزامنة…' : ' زامن دلوقتي') + '</button></div>';
}

/* Ready to draw? Otherwise shows loading, setup or error, and returns false. */
function finGate(v) {
  if (!isAdmin()) { v.innerHTML = '<div class="empty">الصفحة دي للمديرين بس</div>'; return false; }
  if (!S.fin.loaded) {
    v.innerHTML = '<div class="kpis k4" aria-busy="true" aria-label="جاري التحميل">' + '<div class="card skel-card"><span class="skel" style="width:40%"></span><span class="skel" style="width:70%;height:20px"></span></div>'.repeat(4) + '</div>';
    loadFin().then(() => { if (FIN_ROUTES.includes(S.route)) renderAll(); });
    return false;
  }
  if (S.fin.missing) {
    v.innerHTML = '<div class="card pad fin-setup"><b>القسم المالي محتاج تجهيز قاعدة البيانات</b><p class="muted small">شغّل ملف <code dir="ltr">supabase/migrations/20261208_hq_finance.sql</code> على مشروع Supabase مرة واحدة، وبعدها ارجع هنا. الجداول مقفولة للمديرين بس.</p><button class="btn sm" id="finRetry">' + ic('repeat') + ' جرّب تاني</button></div>';
    $('#finRetry').onclick = () => { S.fin.loaded = false; renderAll(); };
    return false;
  }
  if (S.fin.error) {
    v.innerHTML = '<div class="alert bad">تعذر تحميل البيانات المالية. <button class="linkbtn" id="finRetry">حاول تاني</button></div>';
    $('#finRetry').onclick = () => { S.fin.loaded = false; renderAll(); };
    return false;
  }
  return true;
}

/* ───────── PERIODS & MATH ───────── */
function periodMonths(ym, p) {
  const y = ym.slice(0, 4), m = +ym.slice(5);
  if (p === 'q') { const qs = m - ((m - 1) % 3); return [0, 1, 2].map(i => y + '-' + pad(qs + i)); }
  if (p === 'y') return Array.from({ length: m }, (_, i) => y + '-' + pad(i + 1));
  return [ym];
}
const prevPeriod = (ym, p) => p === 'q' ? periodMonths(ymAdd(ym, -3), 'q') : p === 'y' ? periodMonths(ymAdd(ym, -12), 'y') : [ymAdd(ym, -1)];
function periodName(ym, p) {
  if (p === 'q') return 'الربع ' + Math.ceil(+ym.slice(5) / 3) + ' · ' + ym.slice(0, 4);
  if (p === 'y') return 'يناير – ' + AR_MONTHS[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
  return ymName(ym);
}
/* Delivery money belongs to the courier, never to Muhra. Whatever customers paid for shipping is booked as a courier
   cost in the same month, so it adds nothing to gross or net profit. Courier bills typed in as expenses (category
   'shipping') pay that amount off first, in whatever month they arrive, so nothing is counted twice; only the part
   above everything customers have paid so far (free shipping, dearer deliveries) is an extra cost on Muhra. */
function courierBook() {
  const st = finStart(), paid = {}, bills = {};
  S.fin.sales.forEach(r => { const m = ymOf(r.month); if (m >= st) paid[m] = (paid[m] || 0) + (+r.shipping_collected || 0); });
  S.fin.exp.forEach(e => { const m = ymOf(e.spent_on); if (m >= st && e.category === 'shipping') bills[m] = (bills[m] || 0) + (+e.amount || 0); });
  let p = 0, b = 0, top = 0; const extra = {};
  [...new Set(Object.keys(paid).concat(Object.keys(bills)))].sort().forEach(m => {
    p += paid[m] || 0; b += bills[m] || 0;
    const over = Math.max(top, b - p); extra[m] = over - top; top = over;
  });
  return { extra, paid: p, bills: b, owed: Math.max(0, p - b) };
}
function finCalc(months) {
  const st = finStart(); months = months.filter(m => m >= st);
  const set = new Set(months), f = S.fin;
  const sales = f.sales.filter(r => set.has(ymOf(r.month)));
  const o = { months, gross: sumBy(sales, 'gross'), discounts: sumBy(sales, 'discounts'), returns: sumBy(sales, 'returns_value'), shipping: sumBy(sales, 'shipping_collected'),
    orders: sumBy(sales, 'orders'), returned: sumBy(sales, 'returned_orders'), units: sumBy(sales, 'units'), byChannel: {}, byCat: {}, grp: { cogs: 0, fulfil: 0, marketing: 0, ops: 0 } };
  sales.forEach(r => { const c = o.byChannel[r.channel] || (o.byChannel[r.channel] = { net: 0, orders: 0 }); c.net += (+r.gross || 0) - (+r.discounts || 0) - (+r.returns_value || 0); c.orders += +r.orders || 0; });
  f.exp.forEach(e => { if (!set.has(ymOf(e.spent_on))) return; const k = ECM[e.category] ? e.category : 'misc', a = +e.amount || 0; o.byCat[k] = (o.byCat[k] || 0) + a; o.grp[ECM[k].g] += a; });
  // courier: customers' shipping is o.courier; the shipping category keeps only what Muhra paid on top of it
  o.courier = o.shipping;
  const extra = courierBook().extra, own = [...set].reduce((a, m) => a + (extra[m] || 0), 0);
  o.grp.fulfil += own - (o.byCat.shipping || 0); o.byCat.shipping = own;
  o.payroll = f.pay.filter(p => set.has(ymOf(p.period))).reduce((a, p) => a + payCalc(p).cost, 0);
  o.netSales = o.gross - o.discounts - o.returns; o.revenue = o.netSales + o.shipping;
  // Cost of goods = cost per item (Shopify) x pieces sold and kept. Fabric, workshop and stock purchases go into
  // inventory, so they are listed under the statement but not subtracted again.
  o.cogs = sumBy(sales, 'cogs'); o.cogsMissing = sumBy(sales, 'cogs_missing_units'); o.purchases = o.grp.cogs;
  o.gp = o.revenue - o.courier - o.cogs;
  o.opex = o.grp.fulfil + o.grp.marketing + o.grp.ops + o.payroll;
  o.ebit = o.gp - o.opex; o.costs = o.courier + o.cogs + o.opex;
  o.taxRate = +f.cfg.tax_rate || 0; o.tax = o.ebit > 0 ? o.ebit * o.taxRate / 100 : 0; o.net = o.ebit - o.tax;
  o.ads = AD_CATS.reduce((a, k) => a + (o.byCat[k] || 0), 0);
  o.any = sales.length > 0 || o.costs > 0 || o.purchases > 0;
  return o;
}
function delta(cur, prev, goodUp = true) {
  if (!prev || !isFinite(cur)) return '';
  const d = (cur - prev) / Math.abs(prev) * 100; if (!isFinite(d)) return '';
  const up = d >= 0, flat = Math.abs(d) < 0.5, good = up === goodUp;
  return '<span class="delta ' + (flat ? '' : good ? 'up' : 'down') + '" title="مقارنة بالفترة اللي قبلها">' + (flat ? '=' : (up ? '▲ ' : '▼ ') + Math.abs(Math.round(d)) + '%') + '</span>';
}
const fkpi = (label, value, sub, cls) => '<div class="card fkpi' + (cls ? ' ' + cls : '') + '"><div class="l">' + label + '</div><div class="v">' + value + '</div><div class="s">' + (sub || '&nbsp;') + '</div></div>';

/* ───────── SHARED: month bar ───────── */
function finBar(withPeriod, actions) {
  const f = S.fin, title = withPeriod ? periodName(f.ym, f.period) : ymName(f.ym);
  return '<div class="fin-bar noprint"><div class="mnav"><button class="btn sm ghost" data-ym="-1" aria-label="الفترة اللي قبل"' + (f.ym <= finStart() ? ' disabled' : '') + '>' + ic('chevR', 18) + '</button>' +
    '<b aria-live="polite">' + esc(title) + '</b><button class="btn sm ghost" data-ym="1" aria-label="الفترة اللي بعد"' + (f.ym >= thisYm() ? ' disabled' : '') + '>' + ic('chevL', 18) + '</button></div>' +
    (withPeriod ? '<div class="seg" role="tablist" aria-label="الفترة">' + [['m', 'شهر'], ['q', 'ربع سنة'], ['y', 'من أول السنة']].map(([k, n]) => '<button role="tab" aria-selected="' + (f.period === k) + '" class="' + (f.period === k ? 'on' : '') + '" data-per="' + k + '">' + n + '</button>').join('') + '</div>' : '') +
    '<div class="sp"></div><div class="fin-act">' + (actions || '') + '</div></div>';
}
function bindFinBar(v, withPeriod) {
  $$('[data-ym]', v).forEach(b => b.onclick = () => {
    const step = withPeriod ? ({ m: 1, q: 3, y: 12 })[S.fin.period] : 1;
    S.fin.ym = ymAdd(S.fin.ym, +b.dataset.ym * step); if (S.fin.ym > thisYm()) S.fin.ym = thisYm(); if (S.fin.ym < finStart()) S.fin.ym = finStart(); renderAll();
  });
  $$('[data-per]', v).forEach(b => b.onclick = () => { S.fin.period = b.dataset.per; renderAll(); });
}

/* ───────── PROFIT & LOSS ───────── */
function plRows(c, p) {
  const R = [], line = (k, l, a, b, ind) => R.push({ k, l, a, b, ind }),
    cost = (k, l, a, b, ind) => R.push({ k, l, a: -a, b: -b, ind, cost: true });   // shown as a deduction; "up" means it grew
  const catLines = g => EXP_CATS.filter(x => x.g === g && ((c.byCat[x.k] || 0) || (p.byCat[x.k] || 0))).forEach(x => cost('line', x.k === 'shipping' ? 'شحن على حساب مهرة (زيادة عن اللي دفعه العملاء)' : x.n, c.byCat[x.k] || 0, p.byCat[x.k] || 0, 1));
  line('sec', 'الإيرادات');
  line('line', 'إجمالي المبيعات', c.gross, p.gross);
  cost('line', 'الخصومات والكوبونات', c.discounts, p.discounts);
  cost('line', 'المرتجعات والقطع الملغية', c.returns, p.returns);
  line('sub', 'صافي المبيعات', c.netSales, p.netSales);
  line('line', 'شحن دفعه العملاء (فلوس شركة الشحن)', c.shipping, p.shipping);
  line('total', 'إجمالي الإيرادات', c.revenue, p.revenue);
  line('sec', 'شركة الشحن');
  cost('line', 'مصروف شركة الشحن (كل الشحن اللي دفعه العملاء)', c.courier, p.courier, 1);
  line('sec', 'تكلفة البضاعة المباعة');
  cost('line', 'تكلفة القطع المباعة (تكلفة المنتج في Shopify × القطع)', c.cogs, p.cogs, 1);
  cost('sub', 'إجمالي تكلفة البضاعة', c.cogs, p.cogs);
  line('total', 'مجمل الربح', c.gp, p.gp);
  line('sec', 'المصروفات التشغيلية');
  ['fulfil', 'marketing'].forEach(g => { cost('grp', FIN_GROUPS[g], c.grp[g], p.grp[g]); catLines(g); });
  cost('grp', 'المرتبات والأجور', c.payroll, p.payroll);
  cost('grp', FIN_GROUPS.ops, c.grp.ops, p.grp.ops); catLines('ops');
  cost('sub', 'إجمالي المصروفات التشغيلية', c.opex, p.opex);
  line('total', 'الربح التشغيلي', c.ebit, p.ebit);
  cost('line', 'ضريبة دخل تقديرية (' + c.taxRate + '% من الربح)', c.tax, p.tax);
  line('grand', 'صافي الربح', c.net, p.net);
  if (c.purchases || p.purchases) { line('sec', 'للعلم: ' + FIN_GROUPS.cogs); catLines('cogs'); cost('memo', 'إجمالي الإنتاج والمشتريات (مش محسوب في الربح)', c.purchases, p.purchases); }
  return R;
}
function costMissingNote(c) {
  if (!c.cogsMissing) return '';
  const list = (S.fin.cfg.cost_missing || []).slice(0, 12);
  return '<div class="alert warn fin-miss">' + ic('alert') + '<div><b>' + c.cogsMissing + ' قطعة اتباعت من غير تكلفة في Shopify</b>، فتكلفة البضاعة أقل من الحقيقة والربح أعلى. افتح المنتج في Shopify وحط «Cost per item»، والقائمة هتتصلح في المزامنة الجاية.' +
    (list.length ? '<ul class="miss-list">' + list.map(x => '<li>' + esc(x.title) + ' <span class="muted">× ' + (+x.units || 0) + '</span></li>').join('') + '</ul>' : '') + '</div></div>';
}
function courierNote() {
  const k = courierBook(); if (!k.paid && !k.bills) return '';
  return ' من بداية الدفاتر العملاء دفعوا شحن ' + plain(k.paid) + ' ج.م، واتسجل مدفوع لشركة الشحن ' + plain(k.bills) + ' ج.م' + (k.owed ? '، والباقي ' + plain(k.owed) + ' ج.م. لما تدفع لشركة الشحن سجّله في المصروفات على بند «' + ECM.shipping.n + '»، ومش هيتخصم مرتين.' : '.');
}
function plTable(c, p) {
  const rows = plRows(c, p);
  const pc = a => c.revenue ? fmtPct(a / c.revenue * 100) : '—';
  return '<div class="card fin-pl"><table class="tb pl"><caption class="sr">قائمة الدخل لفترة ' + esc(periodName(S.fin.ym, S.fin.period)) + '</caption><thead><tr><th scope="col">البند</th><th scope="col" class="n">الفترة دي</th><th scope="col" class="n">% من الإيراد</th><th scope="col" class="n hm">الفترة اللي قبل</th><th scope="col" class="n hm">التغيير</th></tr></thead><tbody>' +
    rows.map(r => r.k === 'sec' ? '<tr class="sec"><th colspan="5" scope="rowgroup">' + r.l + '</th></tr>' :
      '<tr class="' + r.k + (r.ind ? ' ind' : '') + '"><th scope="row">' + esc(r.l) + '</th><td class="n">' + finMoney(r.a, false) + '</td><td class="n pc">' + pc(Math.abs(r.a)) + '</td><td class="n hm">' + finMoney(r.b, false) + '</td><td class="n hm">' + (r.cost ? delta(-r.a, -r.b, false) : delta(r.a, r.b)) + '</td></tr>').join('') +
    '</tbody></table><div class="muted small fin-note">المبالغ بالجنيه المصري. الأرقام بين قوسين خصم أو خسارة. المرتبات بتتحسب من صفحة المرتبات تلقائي. تكلفة البضاعة من خانة «Cost per item» لكل منتج في Shopify؛ مصاريف الإنتاج والقماش بتدخل المخزون ومش بتتخصم تاني. الشحن اللي العميل بيدفعه بيتسجل كله مصروف لشركة الشحن، فمش بيدخل في الربح.' + courierNote() + '</div>' + costMissingNote(c) + '</div>';
}
function finTrend(endYm) {
  const months = Array.from({ length: 6 }, (_, i) => ymAdd(endYm, i - 5)).filter(m => m >= finStart()), n = months.length;
  const d = months.map(m => { const c = finCalc([m]); return { m, rev: c.revenue, cost: c.costs, net: c.net }; });
  const hi = Math.max(1, ...d.map(x => Math.max(x.rev, x.cost, x.net))), lo = Math.min(0, ...d.map(x => x.net));
  const W = 600, H = 210, pt = 12, pb = 30, ch = H - pt - pb, cw = W / n, y = v => pt + (hi - v) / (hi - lo) * ch, z = y(0);
  let g = '<line x1="0" x2="' + W + '" y1="' + z + '" y2="' + z + '" class="zero"/>';
  const pts = [];
  d.forEach((x, i) => {
    const cx = W - (i + 0.5) * cw, bw = Math.min(24, cw * 0.26);           // right to left: oldest month on the right
    g += '<rect class="b-rev" x="' + (cx + 2) + '" y="' + y(x.rev) + '" width="' + bw + '" height="' + Math.max(0, z - y(x.rev)) + '" rx="3"><title>' + ymName(x.m) + ' · الإيرادات ' + plain(x.rev) + '</title></rect>';
    g += '<rect class="b-cost" x="' + (cx - bw - 2) + '" y="' + y(x.cost) + '" width="' + bw + '" height="' + Math.max(0, z - y(x.cost)) + '" rx="3"><title>' + ymName(x.m) + ' · التكاليف ' + plain(x.cost) + '</title></rect>';
    g += '<text x="' + cx + '" y="' + (H - 9) + '" text-anchor="middle" class="ax' + (x.m === endYm ? ' cur' : '') + '">' + AR_MONTHS[+x.m.slice(5) - 1] + '</text>';
    pts.push([cx, y(x.net), x]);
  });
  g += '<polyline class="l-net" points="' + pts.map(q => q[0] + ',' + q[1]).join(' ') + '"/>' + pts.map(q => '<circle class="p-net' + (q[2].net < 0 ? ' neg' : '') + '" cx="' + q[0] + '" cy="' + q[1] + '" r="4"><title>' + ymName(q[2].m) + ' · صافي الربح ' + plain(q[2].net) + '</title></circle>').join('');
  return '<figure class="card ftrend"><figcaption><b>' + (n < 6 ? 'من بداية الدفاتر' : 'آخر ٦ شهور') + '</b><span class="lg"><i class="k-rev"></i>الإيرادات</span><span class="lg"><i class="k-cost"></i>التكاليف</span><span class="lg"><i class="k-net"></i>صافي الربح</span></figcaption>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="الإيرادات والتكاليف وصافي الربح بالشهر: ' + d.map(x => ymName(x.m) + ' صافي ' + plain(x.net)).join('، ') + '">' + g + '</svg></figure>';
}
/* Health checks with ranges usual for an online fashion brand. */
function finChecks(c) {
  if (!c.revenue) return '';
  const out = [], add = (lvl, t, d) => out.push('<li class="chk-' + lvl + '"><span class="dotc" aria-hidden="true"></span><div><b>' + t + '</b><div class="muted small">' + d + '</div></div><span class="sr">' + ({ ok: 'كويس', warn: 'محتاج متابعة', bad: 'محتاج تدخل' })[lvl] + '</span></li>');
  const gm = c.gp / c.revenue * 100;
  add(c.cogsMissing ? 'warn' : gm >= 55 ? 'ok' : gm >= 45 ? 'warn' : 'bad', 'هامش مجمل الربح ' + fmtPct(gm), (c.cogsMissing ? 'تقريبي: ' + c.cogsMissing + ' قطعة مالهاش تكلفة في Shopify. ' : '') + 'المعتاد لبراندات الملابس أونلاين 55–65%. لو أقل: راجع التسعير، سعر متر القماش، أو تكلفة الورشة للقطعة.');
  if (c.orders) { const rr = c.returned / c.orders * 100; add(rr <= 10 ? 'ok' : rr <= 18 ? 'warn' : 'bad', 'نسبة المرتجعات ' + fmtPct(rr), 'أغلب مرتجعات الملابس بسبب المقاس. جدول مقاسات لكل موديل، طول وقياسات الموديل في الصور، وفيديو للخامة بيقللوها.'); }
  const mk = c.grp.marketing / c.revenue * 100;
  add(mk <= 20 ? 'ok' : mk <= 30 ? 'warn' : 'bad', 'التسويق ' + fmtPct(mk) + ' من الإيراد', '15–25% طبيعي في مرحلة النمو. أعلى من 30% لفترة طويلة بياكل الربح.');
  if (c.ads) { const mer = c.netSales / c.ads; add(mer >= 4 ? 'ok' : mer >= 2.5 ? 'warn' : 'bad', 'العائد على الإعلانات ' + mer.toFixed(1) + 'x', 'صافي المبيعات ÷ صرف إعلانات ميتا وتيك توك. أقل من 2.5x غالبًا معناه خسارة بعد تكلفة البضاعة والشحن.'); }
  if (c.payroll) { const pr = c.payroll / c.revenue * 100; add(pr <= 20 ? 'ok' : pr <= 30 ? 'warn' : 'bad', 'المرتبات ' + fmtPct(pr) + ' من الإيراد', 'الهدف أقل من 20%.'); }
  const cm = (c.revenue - c.courier - c.cogs - c.grp.fulfil - c.grp.marketing) / c.revenue, fixed = c.payroll + c.grp.ops;
  if (cm > 0 && fixed > 0) { const be = fixed / cm; add(c.revenue >= be ? 'ok' : 'bad', 'نقطة التعادل ' + plain(be) + ' ج.م', 'الإيراد اللي يغطي المرتبات والمصاريف الثابتة بهامش المساهمة الحالي (' + fmtPct(cm * 100) + ').'); }
  else if (cm <= 0) add('bad', 'مفيش نقطة تعادل بالأرقام دي', 'البضاعة والشحن والتسويق بياكلوا الإيراد كله (هامش المساهمة ' + fmtPct(cm * 100) + ')، فزيادة المبيعات لوحدها مش هتغطي المصاريف الثابتة. راجع السعر أو صرف الإعلانات.');
  return '<div class="card pad fin-checks"><div class="fh">' + ic('target') + ' <b>صحة البيزنس</b></div><ul>' + out.join('') + '</ul></div>';
}
function channelMix(c) {
  const ch = Object.entries(c.byChannel).filter(([, x]) => x.net > 0).sort((a, b) => b[1].net - a[1].net);
  if (!ch.length) return '';
  const tot = ch.reduce((a, [, x]) => a + x.net, 0);
  return '<div class="card pad fin-mix"><div class="fh">' + ic('bag') + ' <b>المبيعات حسب القناة</b></div>' + ch.map(([k, x]) => {
    const share = x.net / tot * 100;
    return '<div class="mixrow"><div class="row"><span class="grow">' + esc(CHANNELS[k] || k) + '</span><span class="muted small">' + x.orders + ' أوردر</span><b>' + finMoney(x.net) + '</b></div><div class="bar" role="img" aria-label="' + fmtPct(share) + '"><i style="width:' + share.toFixed(1) + '%"></i></div></div>';
  }).join('') + '</div>';
}
function viewFinance(v) {
  if (!finGate(v)) return;
  const f = S.fin, cur = periodMonths(f.ym, f.period), c = finCalc(cur), p = finCalc(prevPeriod(f.ym, f.period));
  const thisMonthSales = f.sales.filter(r => ymOf(r.month) === f.ym).length;
  autoSyncShopify();
  const acts = '<button class="btn sm" id="plSales">' + ic('bag') + ' مبيعات ' + esc(AR_MONTHS[+f.ym.slice(5) - 1]) + '</button>' +
    '<button class="btn sm ghost" id="plCsv" aria-label="تحميل CSV">' + ic('download') + '<span class="hm">CSV</span></button>' +
    '<button class="btn sm ghost" id="plPrint" aria-label="طباعة أو PDF">' + ic('printer') + '<span class="hm">طباعة</span></button>' +
    '<button class="btn sm ghost" id="plCfg" aria-label="إعدادات المالية">' + ic('key') + '<span class="hm">الإعدادات</span></button>';
  v.innerHTML = '<div class="print-only fin-ph"><b>Muhra · قائمة الدخل</b><span>' + esc(periodName(f.ym, f.period)) + '</span></div>' + finBar(true, acts) + shopifyStatus() +
    (!thisMonthSales && f.period === 'm' ? '<div class="alert info fin-nudge noprint">' + ic('alert') + ' مفيش مبيعات لشهر ' + esc(AR_MONTHS[+f.ym.slice(5) - 1]) + ' لسه. Shopify بيتسحب لوحده؛ <button class="linkbtn" id="plSales2">ضيف مبيعات المعارض والجملة يدوي</button></div>' : '') +
    '<div class="kpis k4 fin-kpis">' +
      fkpi('صافي المبيعات', finMoney(c.netSales), delta(c.netSales, p.netSales) + (c.orders ? ' <span>' + c.orders + ' أوردر · متوسط ' + plain(c.netSales / c.orders) + '</span>' : '')) +
      fkpi('مجمل الربح', finMoney(c.gp), (c.revenue ? 'هامش ' + fmtPct(c.gp / c.revenue * 100) + ' ' : '') + delta(c.gp, p.gp)) +
      fkpi('صافي الربح', finMoney(c.net), (c.revenue ? 'هامش ' + fmtPct(c.net / c.revenue * 100) + ' ' : '') + delta(c.net, p.net), c.net < 0 ? 'neg' : 'pos') +
      fkpi('المصروفات الكلية', finMoney(c.costs), delta(c.costs, p.costs, false) + ' <span>منها شحن ' + plain(c.courier + c.byCat.shipping) + '</span>') +
    '</div>' +
    (c.any || p.any ? '<div class="fin-grid">' + finTrend(f.period === 'm' ? f.ym : cur[cur.length - 1]) + finChecks(c) + channelMix(c) + '</div>' + plTable(c, p)
      : '<div class="empty fin-empty"><b>ابدأ القائمة المالية</b><p>مبيعات Shopify بتتسحب تلقائي. ضيف المبيعات التانية، والمصروفات من صفحة المصروفات، وجهّز المرتبات. القائمة بتتبني لوحدها.</p><div class="row wrap" style="justify-content:center"><button class="btn pri" id="plSales3">' + ic('bag') + ' مبيعات يدوي</button><button class="btn" data-go2="expenses">' + ic('wallet') + ' المصروفات</button><button class="btn" data-go2="payroll">' + ic('payroll') + ' المرتبات</button></div></div>');
  bindFinBar(v, true);
  ['#plSales', '#plSales2', '#plSales3'].forEach(q => { const b = $(q, v); if (b) b.onclick = () => openSales(f.ym); });
  $$('[data-go2]', v).forEach(b => b.onclick = () => go(b.dataset.go2));
  $('#plPrint').onclick = () => window.print();
  $('#plCfg').onclick = openFinSettings;
  $('#plSync').onclick = () => syncShopify();
  $('#plCsv').onclick = () => csvDownload('muhra-pnl-' + cur[0] + (cur.length > 1 ? '_' + cur[cur.length - 1] : '') + '.csv',
    [['البند', periodName(f.ym, f.period), 'الفترة اللي قبل']].concat(plRows(c, p).map(r => r.k === 'sec' ? [r.l, '', ''] : [r.l, Math.round(r.a), Math.round(r.b)])));
}

/* Sales for one month. Shopify rows are read-only; the rest are typed in per channel. */
function openSales(ym) {
  const mine = S.fin.sales.filter(r => ymOf(r.month) === ym);
  const shop = mine.filter(r => r.source === 'shopify');
  const rows = Object.fromEntries(mine.filter(r => (r.source || 'manual') === 'manual').map(r => [r.channel, r]));
  const F = [['orders', 'عدد الأوردرات'], ['units', 'عدد القطع'], ['gross', 'إجمالي المبيعات (ج.م)'], ['discounts', 'خصومات وكوبونات'], ['returns_value', 'قيمة المرتجعات'], ['returned_orders', 'أوردرات مرتجعة'], ['shipping_collected', 'شحن محصّل من العملاء'], ['cogs', 'تكلفة القطع المباعة']];
  const shopBox = shop.length
    ? '<div class="card pad chbox shopbox"><div class="row"><b class="grow">' + ic('bag') + ' من Shopify (تلقائي)</b><span class="muted small">' + (S.fin.cfg.shopify_synced_at ? fmtTime(S.fin.cfg.shopify_synced_at) : '') + '</span></div>' +
      '<div class="tscroll"><table class="pl shopt"><thead><tr><th>القناة</th><th>أوردرات</th><th>إجمالي</th><th>خصومات</th><th>مرتجعات</th><th>شحن</th><th>تكلفة البضاعة</th></tr></thead><tbody>' +
      shop.map(r => '<tr><td>' + esc(CHANNELS[r.channel] || r.channel) + '</td><td>' + (+r.orders || 0) + '</td><td>' + plain(+r.gross || 0) + '</td><td>' + plain(+r.discounts || 0) + '</td><td>' + plain(+r.returns_value || 0) + '</td><td>' + plain(+r.shipping_collected || 0) + '</td><td>' + plain(+r.cogs || 0) + (+r.cogs_missing_units ? ' <span class="badc" title="قطع من غير تكلفة">(' + r.cogs_missing_units + ' ناقص)</span>' : '') + '</td></tr>').join('') +
      '</tbody></table></div><div class="muted small">بتتحدث كل ساعة. الأوردرات الملغية مش محسوبة. المرتجعات، ومعاها القطع اللي اتشالت من الأوردر، بتتحسب على شهر الأوردر.</div></div>'
    : '<div class="alert info">' + ic('alert') + ' مفيش أوردرات Shopify متزامنة للشهر ده. دوس "زامن دلوقتي" في صفحة القائمة.</div>';
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">مبيعات ' + esc(ymName(ym)) + '</b></div><div class="sb">' + shopBox +
    '<div class="sectitle">مبيعات برة Shopify</div><p class="muted small">المعارض والجملة والبيع المباشر اللي مااتسجلش على Shopify. متكررش أرقام Shopify هنا. سيب الخانة فاضية لو مفيش.</p>' +
    Object.entries(CHANNELS).map(([k, n]) => { const r = rows[k] || {}; return '<fieldset class="card pad chbox"><legend>' + n + '</legend><div class="g3">' + F.map(([fk, fl]) => '<div><label class="lb" for="s_' + k + '_' + fk + '">' + fl + '</label>' + numInp('s_' + k + '_' + fk, r[fk] ? Math.round(+r[fk] * 100) / 100 : '') + '</div>').join('') + '</div></fieldset>'; }).join('') +
    '</div><div class="sf"><button class="btn pri" id="sSave">حفظ</button><button class="btn ghost" id="sCancel">إلغاء</button></div>');
  $('#x').onclick = closeSheet; $('#sCancel').onclick = closeSheet;
  $('#sSave').onclick = async () => {
    const btn = $('#sSave'); btn.disabled = true; btn.textContent = 'جاري الحفظ…';
    const up = [], del = [];
    Object.keys(CHANNELS).forEach(k => {
      const rec = { month: ym + '-01', channel: k, source: 'manual', created_by: S.me.id, updated_at: new Date().toISOString() };
      F.forEach(([fk]) => { const n = toNum($('#s_' + k + '_' + fk).value); rec[fk] = /orders|units/.test(fk) ? Math.max(0, Math.round(n)) : Math.max(0, Math.round(n * 100) / 100); });
      if (F.some(([fk]) => rec[fk] > 0)) up.push(rec); else if (rows[k]) del.push(rows[k].id);
    });
    let ok = true;
    if (up.length) { const { error } = await sb.from('hq_fin_sales').upsert(up, { onConflict: 'month,channel,source' }); if (error) { ok = false; console.error(error); } }
    if (ok && del.length) { const { error } = await sb.from('hq_fin_sales').delete().in('id', del).eq('source', 'manual'); if (error) { ok = false; console.error(error); } }
    if (!ok) { btn.disabled = false; btn.textContent = 'حفظ'; return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
    closeSheet(); await loadFin(true); renderAll(); toast('اتسجلت المبيعات', 1200);
  };
}
function openFinSettings() {
  const cfg = S.fin.cfg, b = cfg.budgets || {};
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">إعدادات المالية</b></div><div class="sb">' +
    '<label class="lb" for="cStart">بداية الدفاتر</label><input class="inp" type="month" id="cStart" value="' + finStart() + '" max="' + thisYm() + '">' +
    '<div class="muted small" style="margin-top:4px">الشهور اللي قبلها مش بتظهر ولا بتتحسب، ومش بتتسحب من Shopify.</div>' +
    '<label class="lb" for="cTax">نسبة ضريبة الدخل التقديرية (%)</label>' + numInp('cTax', cfg.tax_rate, '22.5') +
    '<div class="muted small" style="margin-top:4px">بتتخصم من الربح التشغيلي لو موجب. 22.5% هي ضريبة الشركات في مصر. خليها 0 لو مش عايز تحسبها.</div>' +
    '<div class="sectitle">مبيعات Shopify</div><div class="muted small">بتتسحب كل ساعة للشهر الحالي واللي قبله. لو عدّلت أوردرات قديمة أو تكلفة منتجات، اسحب كل الشهور من جديد:</div>' +
    '<button class="btn sm" id="cBackfill" style="margin-top:8px">' + ic('repeat') + ' اسحب من Shopify من بداية الدفاتر</button>' +
    '<div class="sectitle">الميزانية الشهرية لكل بند</div><div class="muted small">بتظهر في صفحة المصروفات كمؤشر صرف. سيبها فاضية للبنود اللي مالهاش ميزانية.</div>' +
    Object.entries(FIN_GROUPS).map(([g, gn]) => '<fieldset class="card pad chbox"><legend>' + gn + '</legend><div class="g2">' + EXP_CATS.filter(c => c.g === g).map(c => '<div><label class="lb" for="bd_' + c.k + '">' + c.n + '</label>' + numInp('bd_' + c.k, b[c.k] || '') + '</div>').join('') + '</div></fieldset>').join('') +
    '</div><div class="sf"><button class="btn pri" id="cSave">حفظ</button></div>');
  $('#x').onclick = closeSheet;
  $('#cBackfill').onclick = async () => {
    const b = $('#cBackfill'); b.disabled = true; b.textContent = 'جاري السحب… ممكن ياخد دقيقة';
    const back = Math.min(24, Math.max(1, (+thisYm().slice(0, 4) - +finStart().slice(0, 4)) * 12 + (+thisYm().slice(5) - +finStart().slice(5)) + 1));
    const ok = await syncShopify({ backfill: back, quiet: true });
    b.disabled = false; b.textContent = ok ? 'تم' : 'فشل — حاول تاني';
    toast(ok ? 'اتسحبت المبيعات' : 'السحب فشل', 2000);
  };
  $('#cSave').onclick = async () => {
    const budgets = {}; EXP_CATS.forEach(c => { const n = toNum($('#bd_' + c.k).value); if (n > 0) budgets[c.k] = n; });
    const tax = Math.min(100, Math.max(0, toNum($('#cTax').value)));
    const sm = /^\d{4}-\d{2}$/.test($('#cStart').value) ? $('#cStart').value + '-01' : finStart() + '-01';
    $('#cSave').disabled = true;
    if (await finSave(sb.from('hq_fin_settings').upsert({ id: 1, tax_rate: tax, budgets, start_month: sm, updated_by: S.me.id, updated_at: new Date().toISOString() }), 'تم الحفظ')) closeSheet();
    else $('#cSave').disabled = false;
  };
}

/* ───────── EXPENSES ───────── */
function viewExpenses(v) {
  if (!finGate(v)) return;
  const f = S.fin, ym = f.ym, budgets = f.cfg.budgets || {};
  const list = f.exp.filter(e => ymOf(e.spent_on) === ym), prevList = f.exp.filter(e => ymOf(e.spent_on) === ymAdd(ym, -1));
  const total = sumBy(list, 'amount'), prevTotal = sumBy(prevList, 'amount');
  const byCat = {}; list.forEach(e => { const k = ECM[e.category] ? e.category : 'misc'; byCat[k] = (byCat[k] || 0) + (+e.amount || 0); });
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
  const recurring = list.filter(e => e.recurring), prevRec = prevList.filter(e => e.recurring);
  const notCopied = (left => prevRec.filter(e => { const i = left.findIndex(x => x.category === e.category && (x.vendor || '') === (e.vendor || '')); if (i < 0) return true; left.splice(i, 1); return false; }))(recurring.slice());   // one for one: two rents need two copies
  const qq = f.q.trim().toLowerCase();
  const shown = list.filter(e => (!f.grp || (ECM[e.category] || ECM.misc).g === f.grp) && (!qq || [e.vendor, e.note, (ECM[e.category] || {}).n].join(' ').toLowerCase().includes(qq)));
  const budgetTotal = Object.values(budgets).reduce((a, n) => a + (+n || 0), 0);
  const acts = (notCopied.length ? '<button class="btn sm" id="exRec">' + ic('repeat') + ' انسخ الثابت من الشهر اللي فات (' + notCopied.length + ')</button>' : '') +
    '<button class="btn sm ghost" id="exCsv" aria-label="تحميل CSV">' + ic('download') + '<span class="hm">CSV</span></button>';
  v.innerHTML = finBar(false, acts) +
    '<div class="kpis k4 fin-kpis">' +
      fkpi('مصروفات الشهر', finMoney(total), delta(total, prevTotal, false) + ' <span>' + list.length + ' عملية</span>') +
      fkpi('الميزانية', budgetTotal ? finMoney(budgetTotal) : '—', budgetTotal ? 'اتصرف ' + fmtPct(total / budgetTotal * 100) : '<button class="linkbtn" id="exBud">حدّد ميزانية</button>', budgetTotal && total > budgetTotal ? 'neg' : '') +
      fkpi('أكبر بند', top ? esc(ECM[top[0]].n) : '—', top ? finMoney(top[1]) : '', 'txt') +
      fkpi('مصروفات ثابتة', finMoney(sumBy(recurring, 'amount')), recurring.length + ' بند متكرر') +
    '</div>' +
    '<div class="qadd noprint" role="group" aria-label="إضافة سريعة"><span class="muted small">إضافة سريعة:</span>' + QUICK_CATS.map(k => '<button class="chip" data-qcat="' + k + '">+ ' + esc(ECM[k].n.split(' (')[0]) + '</button>').join('') + '</div>' +
    '<div class="fin-grid2">' +
      '<div class="card pad fin-bud"><div class="fh">' + ic('target') + ' <b>الصرف مقابل الميزانية</b></div>' +
        Object.entries(FIN_GROUPS).map(([g, gn]) => {
          const cats = EXP_CATS.filter(c => c.g === g && (byCat[c.k] || budgets[c.k]));
          if (!cats.length) return '';
          return '<div class="budg"><div class="bgh">' + gn + '</div>' + cats.map(c => {
            const s = byCat[c.k] || 0, bud = +budgets[c.k] || 0, w = bud ? Math.min(100, s / bud * 100) : 100, over = bud && s > bud;
            return '<div class="brow"><div class="row"><span class="grow">' + esc(c.n) + '</span><b>' + finMoney(s, false) + '</b>' + (bud ? '<span class="muted small">/ ' + plain(bud) + '</span>' : '') + '</div><div class="bar' + (over ? ' over' : bud ? '' : ' nob') + '" role="img" aria-label="' + (bud ? fmtPct(s / bud * 100) + ' من الميزانية' : 'من غير ميزانية') + '"><i style="width:' + w.toFixed(1) + '%"></i></div></div>';
          }).join('') + '</div>';
        }).join('') + (list.length ? '' : '<div class="muted small">مفيش مصروفات الشهر ده.</div>') + '</div>' +
      '<div class="fin-list"><div class="toolbar noprint"><input class="inp" id="exQ" type="search" placeholder="ابحث بالمورد أو الملاحظة…" value="' + esc(f.q) + '" aria-label="بحث في المصروفات"></div>' +
        '<div class="chips noprint">' + [['', 'الكل']].concat(Object.entries(FIN_GROUPS)).map(([k, n]) => '<button class="chip' + (f.grp === k ? ' on' : '') + '" data-grp="' + k + '">' + n + '</button>').join('') + '</div>' +
        (shown.length ? expList(shown) : '<div class="empty">' + (list.length ? 'مفيش نتائج' : 'لسه مفيش مصروفات في ' + esc(ymName(ym)) + '. اضغط + لإضافة مصروف.') + '</div>') +
      '</div>' +
    '</div>';
  bindFinBar(v, false);
  $$('[data-qcat]', v).forEach(b => b.onclick = () => openExpense(null, { category: b.dataset.qcat }));
  $$('[data-grp]', v).forEach(b => b.onclick = () => { f.grp = b.dataset.grp; renderAll(); });
  $$('[data-exp]', v).forEach(b => b.onclick = () => openExpense(b.dataset.exp));
  const bud = $('#exBud', v); if (bud) bud.onclick = openFinSettings;
  $('#exQ').oninput = e => { f.q = e.target.value; clearTimeout(S._exq); S._exq = setTimeout(() => { renderAll(); const q = $('#exQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 300); };
  $('#exCsv').onclick = () => csvDownload('muhra-expenses-' + ym + '.csv', [['التاريخ', 'البند', 'المجموعة', 'المورد', 'المبلغ', 'اتدفع من', 'ثابت', 'ملاحظة']].concat(list.map(e => { const c = ECM[e.category] || ECM.misc; return [e.spent_on, c.n, FIN_GROUPS[c.g], e.vendor || '', +e.amount, e.account_id && S.fin.accts.length ? accName(e.account_id) : PAY_METHODS[e.method] || '', e.recurring ? 'نعم' : '', e.note || '']; })));
  const rec = $('#exRec', v); if (rec) rec.onclick = async () => {
    if (!confirm('هيتضاف ' + notCopied.length + ' مصروف ثابت من الشهر اللي فات لشهر ' + ymName(ym) + ' بنفس المبالغ. تقدر تعدّل أي واحد بعدها.')) return;
    rec.disabled = true;
    const last = +new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate();
    await finSave(sb.from('hq_fin_expenses').insert(notCopied.map(e => ({ spent_on: ym + '-' + pad(Math.min(last, +String(e.spent_on).slice(8, 10) || 1)), category: e.category, amount: e.amount, vendor: e.vendor, method: e.method, account_id: e.account_id || null, recurring: true, note: e.note, created_by: S.me.id }))), 'اتنسخت المصروفات الثابتة');
  };
}
function expList(list) {
  const days = {}; list.forEach(e => (days[e.spent_on] = days[e.spent_on] || []).push(e));
  return Object.keys(days).sort().reverse().map(d => '<div class="exday"><div class="exdh"><span>' + fmtDay(d) + '</span><span class="muted">' + finMoney(sumBy(days[d], 'amount'), false) + '</span></div><div class="card">' +
    days[d].map(e => { const c = ECM[e.category] || ECM.misc; return '<button class="exrow" data-exp="' + e.id + '"><span class="gdot g-' + c.g + '" aria-hidden="true"></span><span class="grow"><b>' + esc(c.n) + '</b><span class="muted small">' + esc([e.vendor, e.account_id && S.fin.accts.length ? accName(e.account_id) : PAY_METHODS[e.method], e.note].filter(Boolean).join(' · ')) + '</span></span>' + (e.recurring ? '<span class="pill" title="مصروف ثابت كل شهر">' + ic('repeat', 12) + ' ثابت</span>' : '') + '<b class="amt">' + finMoney(e.amount, false) + '</b></button>'; }).join('') +
    '</div></div>').join('');
}
function openExpense(id, pre) {
  const e = id ? S.fin.exp.find(x => x.id === id) : null;
  if (id && !e) return toast('المصروف غير موجود');
  const r = e || Object.assign({ spent_on: S.fin.ym === thisYm() ? today() : S.fin.ym + '-01', method: 'cash', category: 'fabric' }, pre || {});
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">' + (e ? 'تعديل مصروف' : 'مصروف جديد') + '</b></div><div class="sb">' +
    '<label class="lb" for="eAmt">المبلغ (ج.م)</label><input class="inp num big" id="eAmt" inputmode="decimal" dir="ltr" autocomplete="off" value="' + (r.amount ? esc(+r.amount) : '') + '" placeholder="0" required>' +
    '<label class="lb" for="eCat">البند</label><select class="inp" id="eCat">' + catOptions(r.category) + '</select>' +
    '<div class="g2"><div><label class="lb" for="eDate">التاريخ</label><input class="inp" type="date" id="eDate" value="' + esc(r.spent_on) + '" max="' + today() + '"></div>' +
    (S.fin.accts.length ? '<div><label class="lb" for="eAcc">اتدفع من</label><select class="inp" id="eAcc">' + accOptions(r.account_id || methodAcc(r.method)) + '</select></div></div>'
      : '<div><label class="lb" for="eMeth">طريقة الدفع</label><select class="inp" id="eMeth">' + opts(PAY_METHODS, r.method) + '</select></div></div>') +
    '<label class="lb" for="eVen">المورد / الجهة</label><input class="inp" id="eVen" dir="auto" maxlength="120" value="' + esc(r.vendor || '') + '" placeholder="مثلًا: ورشة الحاج سيد، بوسطة، Bosta، ميتا">' +
    '<label class="lb" for="eNote">ملاحظة</label><textarea class="inp" id="eNote" dir="auto" maxlength="500" placeholder="مثلًا: ٤٠ متر كريب لكولكشن الشتا">' + esc(r.note || '') + '</textarea>' +
    '<label class="lb" for="eRcpt">رابط الفاتورة (درايف)</label><input class="inp" id="eRcpt" type="url" dir="ltr" value="' + esc(r.receipt_url || '') + '" placeholder="https://drive.google.com/…">' +
    '<label class="boolrow"><input type="checkbox" id="eRec"' + (r.recurring ? ' checked' : '') + '><span><b>مصروف ثابت كل شهر</b><span class="muted small">زي الإيجار والاشتراكات. تقدر تنسخه للشهر الجديد بضغطة.</span></span></label>' +
    '<div class="alert bad hidden" id="eErr" role="alert"></div>' +
    '</div><div class="sf"><button class="btn pri" id="eSave">' + (e ? 'حفظ' : 'إضافة') + '</button>' + (e ? '<button class="btn bad" id="eDel">' + ic('trash') + ' حذف</button>' : '<button class="btn" id="eMore">حفظ وإضافة غيره</button>') + '</div>');
  $('#x').onclick = closeSheet;
  setTimeout(() => $('#eAmt') && $('#eAmt').focus(), 80);
  const collect = () => {
    const amount = Math.round(toNum($('#eAmt').value) * 100) / 100, rc = $('#eRcpt').value.trim();
    if (!(amount > 0)) { $('#eErr').textContent = 'اكتب المبلغ'; $('#eErr').classList.remove('hidden'); $('#eAmt').focus(); return null; }
    if (rc && !safeUrl(rc)) { $('#eErr').textContent = 'رابط الفاتورة لازم يبدأ بـ https://'; $('#eErr').classList.remove('hidden'); return null; }
    const acc = $('#eAcc') ? accOf($('#eAcc').value) : null;
    const pay = acc ? { account_id: acc.id, method: ACC_METHOD[acc.type] || 'bank' } : { method: $('#eMeth').value };
    return { amount, category: $('#eCat').value, spent_on: $('#eDate').value || today(), ...pay, vendor: $('#eVen').value.trim() || null, note: $('#eNote').value.trim() || null, receipt_url: rc || null, recurring: $('#eRec').checked };
  };
  const save = async again => {
    const d = collect(); if (!d) return;
    $$('.sf .btn').forEach(b => b.disabled = true);
    const ok = await finSave(e ? sb.from('hq_fin_expenses').update(d).eq('id', e.id) : sb.from('hq_fin_expenses').insert(Object.assign(d, { created_by: S.me.id })), e ? 'تم الحفظ' : 'اتضاف المصروف');
    if (!ok) { $$('.sf .btn').forEach(b => b.disabled = false); return; }
    if (again) openExpense(null, { category: d.category, spent_on: d.spent_on, method: d.method, account_id: d.account_id }); else closeSheet();
  };
  $('#eSave').onclick = () => save(false);
  const more = $('#eMore'); if (more) more.onclick = () => save(true);
  const del = $('#eDel'); if (del) del.onclick = async () => { if (!confirm('حذف المصروف ده؟')) return; if (await finSave(sb.from('hq_fin_expenses').delete().eq('id', e.id), 'اتحذف')) closeSheet(); };
  $('#eAmt').onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); save(false); } };
}

/* ───────── PAYROLL ───────── */
const empName = e => e ? (e.member_id && S.teamMap[e.member_id] ? S.teamMap[e.member_id].name : e.name) : 'موظف محذوف';
const empAv = e => e && e.member_id && S.teamMap[e.member_id] ? av(e.member_id) : '<span class="av" style="background:var(--accent)">' + esc((e ? e.name : '?').trim()[0] || '?') + '</span>';
/* Pay plans: each employee has a list of parts that add up to the month's pay.
   fixed      a set amount every month
   commission pct of the month's net sales: on the part above a threshold, or on all of it once the threshold is passed
   target     a set amount for hitting a monthly target (e.g. 26 days with 5 posts), all-or-nothing or in proportion
   per_unit   a rate per piece, post, order…
   daily      a day rate x days worked */
const PLAN_T = { fixed: 'مبلغ ثابت', commission: 'نسبة من المبيعات', target: 'مكافأة على تارجت', per_unit: 'بالقطعة / بالعدد', daily: 'يومية' };
const TGT_RULE = { all: 'كامل لو حقق التارجت، وإلا صفر', prorata: 'بنسبة اللي اتحقق' };
const COM_MODE = { above: 'على اللي فوق الحد بس', all: 'على كل المبيعات لو عدّت الحد' };
const PLAN_PRESETS = [
  ['ثابت', [{ t: 'fixed', label: 'مرتب أساسي', amount: 0 }]],
  ['ثابت + نسبة فوق حد', [{ t: 'fixed', label: 'مرتب أساسي', amount: 0 }, { t: 'commission', label: 'نسبة من المبيعات', pct: 0, threshold: 200000, mode: 'above' }]],
  ['مقابل تارجت محتوى', [{ t: 'target', label: 'بوستات يومية', amount: 0, target: 26, unit: 'يوم نزل فيه 5 بوستات', rule: 'all' }]],
  ['بالقطعة', [{ t: 'per_unit', label: 'بالقطعة', rate: 0, unit: 'قطعة' }]],
  ['يومية', [{ t: 'daily', label: 'يومية', rate: 0 }]]
];
const QTY_T = { target: 1, per_unit: 1, daily: 1 };
const qtyLabel = c => c.t === 'daily' ? 'أيام الشغل' : c.t === 'target' ? 'اللي اتحقق (' + (c.unit || 'من ' + (+c.target || 0)) + ')' : 'العدد (' + (c.unit || 'قطعة') + ')';
function planOf(e) {
  if (!e) return [];
  if (Array.isArray(e.pay_plan) && e.pay_plan.length) return e.pay_plan;
  const o = [];
  if (+e.base_salary) o.push({ t: 'fixed', label: 'مرتب أساسي', amount: +e.base_salary });
  if (+e.allowances) o.push({ t: 'fixed', label: 'بدلات', amount: +e.allowances });
  if (+e.commission_rate) o.push({ t: 'commission', label: 'عمولة مبيعات', pct: +e.commission_rate, threshold: 0, mode: 'above' });
  return o;
}
/* One part for one month. sales = the month's net sales; qty = what was achieved / counted. */
function partCalc(c, sales, qty) {
  const p = { t: c.t, label: c.label || PLAN_T[c.t], amount: 0 };
  if (c.t === 'fixed') p.amount = +c.amount || 0;
  else if (c.t === 'commission') {
    const pct = +c.pct || 0, th = +c.threshold || 0, s = Math.max(0, +sales || 0);
    Object.assign(p, { pct, threshold: th, mode: c.mode || 'above', basis: Math.round(s) });
    p.amount = c.mode === 'all' ? (s >= th ? s * pct / 100 : 0) : Math.max(0, s - th) * pct / 100;
  } else if (c.t === 'target') {
    const tg = Math.max(0, +c.target || 0), q = Math.max(0, +qty || 0), amt = +c.amount || 0;
    Object.assign(p, { qty: q, target: tg, unit: c.unit || '', rule: c.rule || 'all' });
    p.amount = !tg ? 0 : c.rule === 'prorata' ? amt * Math.min(1, q / tg) : (q >= tg ? amt : 0);
  } else if (c.t === 'per_unit' || c.t === 'daily') {
    const q = Math.max(0, +qty || 0); Object.assign(p, { qty: q, rate: +c.rate || 0, unit: c.unit || '' });
    p.amount = q * (+c.rate || 0);
  }
  p.amount = Math.round(p.amount);
  return p;
}
const ltr = t => '\u2066' + t + '\u2069';   // keep formulas left-to-right inside Arabic text
const partNote = p => p.t === 'commission' ? (p.mode === 'all' ? ltr(p.pct + '% × ' + plain(p.basis)) + (p.threshold ? (p.basis < p.threshold ? ' · مبيعات الشهر لسه تحت ' : ' · عدّت ') + plain(p.threshold) : '') : ltr(p.pct + '% × (' + plain(p.basis) + ' − ' + plain(p.threshold) + ')'))
  : p.t === 'target' ? plain(p.qty) + ' من ' + plain(p.target) + (p.unit ? ' ' + p.unit : '') + ' · ' + TGT_RULE[p.rule]
  : p.t === 'per_unit' ? plain(p.qty) + ' ' + (p.unit || 'قطعة') + ' × ' + plain(p.rate)
  : p.t === 'daily' ? plain(p.qty) + ' يوم × ' + plain(p.rate) : '';
/* Parts for a month from the employee's current plan, keeping quantities already typed in. */
function buildParts(plan, ym, prev) {
  const sales = finCalc([ym]).netSales;
  return plan.map((c, i) => {
    const old = (prev || [])[i];
    return partCalc(c, sales, old && old.t === c.t ? old.qty : 0);
  });
}
/* Columns kept for totals: base = fixed parts (absence and % bonuses use it), commission = everything variable. */
const partsTotals = parts => ({ base: parts.filter(p => p.t === 'fixed').reduce((a, p) => a + p.amount, 0), commission: parts.filter(p => p.t !== 'fixed').reduce((a, p) => a + p.amount, 0), allowances: 0 });
function planSummary(plan) {
  if (!plan.length) return 'مفيش نظام حساب';
  return plan.map(c => c.t === 'fixed' ? plain(c.amount) + ' ' + (c.label || 'ثابت')
    : c.t === 'commission' ? ltr((+c.pct || '؟') + '%') + ' ' + (c.threshold ? (c.mode === 'all' ? 'لو المبيعات عدّت ' : 'فوق ') + plain(c.threshold) : 'من المبيعات')
    : c.t === 'target' ? plain(c.amount) + ' لو ' + plain(c.target) + ' ' + (c.unit || '')
    : c.t === 'per_unit' ? plain(c.rate) + ' لكل ' + (c.unit || 'قطعة') : plain(c.rate) + ' لليوم').join(' + ');
}
const planFixed = plan => plan.filter(c => c.t === 'fixed').reduce((a, c) => a + (+c.amount || 0), 0);
const partsKey = ps => (Array.isArray(ps) ? ps : []).map(p => [p.t, p.label, Math.round(+p.amount || 0), +p.qty || 0].join(':')).join('|');
/* Unpaid lines whose stored totals no longer match the plan and the month's sales. */
function staleLines(rows) {
  return rows.filter(r => r.status !== 'paid').map(r => {
    const e = S.fin.emps.find(x => x.id === r.employee_id), plan = planOf(e);
    if (!plan.length) return null;
    const parts = buildParts(plan, ymOf(r.period), r.parts), t = partsTotals(parts);
    return (t.base !== Math.round(+r.base || 0) || t.commission !== Math.round(+r.commission || 0) || partsKey(parts) !== partsKey(r.parts)) ? { id: r.id, parts, ...t } : null;
  }).filter(Boolean);
}

function viewPayroll(v) {
  if (!finGate(v)) return;
  const f = S.fin, ym = f.ym, period = ym + '-01';
  const rows = f.pay.filter(p => ymOf(p.period) === ym);
  const emp = Object.fromEntries(f.emps.map(e => [e.id, e]));
  const missing = f.emps.filter(e => e.active && (!e.start_date || ymOf(e.start_date) <= ym) && !rows.some(r => r.employee_id === e.id));   // not before they joined
  const calcs = rows.map(r => ({ r, c: payCalc(r) }));
  const cost = calcs.reduce((a, x) => a + x.c.cost, 0), net = calcs.reduce((a, x) => a + x.c.net, 0);
  const paid = calcs.filter(x => x.r.status === 'paid').reduce((a, x) => a + x.c.net, 0);
  const mc = finCalc([ym]), rev = mc.revenue;
  const unpaid = rows.filter(r => r.status !== 'paid'), stale = staleLines(rows);
  const acts = (missing.length ? '<button class="btn sm pri" id="pyGen">' + ic('payroll') + ' جهّز مرتبات ' + esc(AR_MONTHS[+ym.slice(5) - 1]) + ' (' + missing.length + ')</button>' : '') +
    (rows.length ? '<button class="btn sm" id="pyBonus">' + ic('star') + ' بونص / عيدية للكل</button>' : '') +
    (unpaid.length ? '<button class="btn sm" id="pyPayAll">' + ic('check') + ' صرف الكل</button>' : '') +
    (rows.length ? '<button class="btn sm ghost" id="pyCsv" aria-label="تحميل CSV">' + ic('download') + '<span class="hm">CSV</span></button>' : '');
  v.innerHTML = finBar(false, acts) +
    (stale.length ? '<div class="alert info fin-nudge">' + ic('repeat') + ' ' + stale.length + ' مرتب اتغير حسابه (مبيعات الشهر بقت ' + plain(mc.netSales) + ' أو نظام الحساب اتعدل). <button class="linkbtn" id="pyRecalc">حدّث المسودات</button></div>' : '') +
    '<div class="kpis k4 fin-kpis">' +
      fkpi('تكلفة المرتبات', finMoney(cost), rev ? fmtPct(cost / rev * 100) + ' من إيراد الشهر' : rows.length + ' موظف') +
      fkpi('الصافي للصرف', finMoney(net), 'بعد السلف والخصومات') +
      fkpi('اتصرف', finMoney(paid), rows.filter(r => r.status === 'paid').length + ' من ' + rows.length, paid && paid >= net ? 'pos' : '') +
      fkpi('باقي', finMoney(net - paid), unpaid.length ? unpaid.length + ' لسه' : 'مفيش', net - paid > 0 ? 'warnk' : '') +
    '</div>' +
    (rows.length ? '<div class="paylist">' + calcs.sort((a, b) => empName(emp[a.r.employee_id]).localeCompare(empName(emp[b.r.employee_id]), 'ar')).map(({ r, c }) => {
      const e = emp[r.employee_id], parts = Array.isArray(r.parts) ? r.parts : [];
      const extra = (+r.allowances || 0) + (+r.overtime || 0) + (+r.bonus || 0), ded = (+r.deductions || 0) + c.absence + (+r.advances || 0);
      const lines = parts.length ? parts.map(p => '<li><span class="grow">' + esc(p.label) + (partNote(p) ? ' <span class="muted">· ' + esc(partNote(p)) + '</span>' : '') + '</span><b>' + plain(p.amount) + '</b></li>').join('')
        : '<li><span class="grow">الأساسي</span><b>' + plain(r.base) + '</b></li>' + (+r.commission ? '<li><span class="grow">عمولة</span><b>' + plain(r.commission) + '</b></li>' : '');
      return '<div class="card payrow"><div class="pwho">' + empAv(e) + '<span class="grow"><b>' + esc(empName(e)) + '</b><span class="muted small">' + esc([e && e.role, e && EMPLOY[e.employment]].filter(Boolean).join(' · ')) + '</span></span><span class="pill st-' + r.status + '">' + PAY_ST[r.status] + '</span></div>' +
        '<ul class="pparts">' + lines + (extra ? '<li class="okc"><span class="grow">أوفر تايم وبونص</span><b>+' + plain(extra) + '</b></li>' : '') + (ded ? '<li class="badc"><span class="grow">خصومات وغياب وسلف</span><b>−' + plain(ded) + '</b></li>' : '') + '</ul>' +
        '<div class="pnet row"><span class="grow muted small">الصافي</span><b>' + finMoney(c.net) + '</b></div>' +
        '<div class="pact"><button class="btn sm" data-pl="' + r.id + '">' + ic('edit') + ' تعديل</button><button class="btn sm ghost" data-slip="' + r.id + '">' + ic('file') + ' قسيمة</button>' + (r.status !== 'paid' ? '<button class="btn sm ok" data-pay="' + r.id + '">' + ic('check') + ' صرف</button>' : '<span class="muted small">اتصرف ' + (r.paid_on ? fmtShort(r.paid_on) : '') + (r.method ? ' · ' + PAY_METHODS[r.method] : '') + '</span>') + '</div></div>';
    }).join('') + '</div>'
      : '<div class="empty">' + (f.emps.length ? 'مرتبات ' + esc(ymName(ym)) + ' لسه متجهزتش. اضغط «جهّز مرتبات الشهر» وهتتحسب لكل موظف حسب نظامه: الثابت، والنسبة من مبيعات الشهر، والتارجت.' : 'ضيف الموظفين الأول (الزرار +)، ولكل واحد نظام حسابه: ثابت، نسبة من المبيعات، تارجت، بالقطعة أو يومية.') + '</div>') +
    '<h2 class="sec">الموظفين <span class="n">' + f.emps.filter(e => e.active).length + '</span><button class="seeall linkbtn" id="pyAddEmp">+ موظف</button></h2>' +
    (f.emps.length ? '<div class="card emplist">' + f.emps.slice().sort((a, b) => (b.active - a.active)).map(e => { const pl = planOf(e), fx = planFixed(pl), varb = pl.some(c => c.t !== 'fixed');
      return '<button class="srow' + (e.active ? '' : ' off') + '" data-emp="' + e.id + '">' + empAv(e) + '<span class="grow"><b>' + esc(empName(e)) + '</b><span class="muted small">' + esc([e.role, EMPLOY[e.employment], e.active ? '' : 'موقوف'].filter(Boolean).join(' · ')) + '</span><span class="muted small plsum">' + esc(planSummary(pl)) + '</span></span><b>' + (fx ? finMoney(fx, false) : '') + (varb ? '<small class="muted">' + (fx ? ' + ' : '') + 'متغير</small>' : '') + '</b></button>'; }).join('') + '</div>' : '');
  bindFinBar(v, false);
  $$('[data-pl]', v).forEach(b => b.onclick = () => openPayLine(b.dataset.pl));
  $$('[data-slip]', v).forEach(b => b.onclick = () => openSlip(b.dataset.slip));
  $$('[data-emp]', v).forEach(b => b.onclick = () => openEmployee(b.dataset.emp));
  $$('[data-pay]', v).forEach(b => b.onclick = () => openPayDialog([b.dataset.pay]));
  $('#pyAddEmp').onclick = () => openEmployee();
  const pa = $('#pyPayAll', v); if (pa) pa.onclick = () => openPayDialog(unpaid.map(r => r.id));
  const rc = $('#pyRecalc', v); if (rc) rc.onclick = async () => {
    rc.disabled = true;
    const res = await Promise.all(stale.map(x => sb.from('hq_fin_payroll').update({ parts: x.parts, base: x.base, commission: x.commission, allowances: 0, updated_at: new Date().toISOString() }).eq('id', x.id)));
    if (res.some(x => x.error)) toast('بعض السطور ماتحدثتش', 3000); else toast('اتحدثت المسودات', 1200);
    await loadFin(true); renderAll();
  };
  const gen = $('#pyGen', v); if (gen) gen.onclick = async () => {
    gen.disabled = true;
    await finSave(sb.from('hq_fin_payroll').insert(missing.map(e => { const parts = buildParts(planOf(e), ym); return Object.assign({ employee_id: e.id, period, parts, created_by: S.me.id }, partsTotals(parts)); })), 'اتجهزت المرتبات كمسودة. دخّل أرقام التارجت والقطع لكل موظف من «تعديل».');
  };
  const bo = $('#pyBonus', v); if (bo) bo.onclick = () => openBonus(rows.filter(r => r.status !== 'paid'));
  const csv = $('#pyCsv', v); if (csv) csv.onclick = () => csvDownload('muhra-payroll-' + ym + '.csv', [['الموظف', 'تفاصيل المستحق', 'ثابت', 'متغير (نسب وتارجت وقطعة)', 'بدلات', 'أوفر تايم', 'بونص', 'خصومات', 'أيام غياب', 'خصم الغياب', 'سلف', 'التكلفة', 'الصافي', 'الحالة', 'تاريخ الصرف']].concat(calcs.map(({ r, c }) => [empName(emp[r.employee_id]), (r.parts || []).map(p => p.label + ': ' + p.amount + (partNote(p) ? ' (' + partNote(p) + ')' : '')).join(' | '), +r.base, +r.commission, +r.allowances, +r.overtime, +r.bonus, +r.deductions, +r.absence_days, c.absence, +r.advances, c.cost, c.net, PAY_ST[r.status], r.paid_on || ''])));
}

/* Editor for a pay plan inside the employee sheet. */
function planEditor(plan) {
  const num = (i, k, v, ph) => '<input class="inp num" data-i="' + i + '" data-k="' + k + '" inputmode="decimal" dir="ltr" autocomplete="off" value="' + (+v ? esc(v) : '') + '" placeholder="' + (ph || '0') + '">';
  const txt = (i, k, v, ph) => '<input class="inp" data-i="' + i + '" data-k="' + k + '" dir="auto" maxlength="60" value="' + esc(v || '') + '" placeholder="' + esc(ph || '') + '">';
  const sel = (i, k, obj, v) => '<select class="inp" data-i="' + i + '" data-k="' + k + '">' + opts(obj, v) + '</select>';
  const fld = (l, h) => '<label class="pf"><span class="lb">' + l + '</span>' + h + '</label>';   // the label wraps the field, so it names it
  return plan.map((c, i) => '<fieldset class="card pad chbox pcomp"><legend>' + PLAN_T[c.t] + '</legend><button class="btn ghost sm pdel" data-del="' + i + '" aria-label="حذف البند">' + ic('trash') + '</button>' +
    fld('اسم البند (بيظهر في القسيمة)', txt(i, 'label', c.label, PLAN_T[c.t], 'اسم البند')) +
    (c.t === 'fixed' ? '<div class="g2">' + fld('المبلغ الشهري', num(i, 'amount', c.amount)) + '</div>'
    : c.t === 'commission' ? '<div class="g3">' + fld('النسبة %', num(i, 'pct', c.pct, '2')) + fld('من بعد مبيعات (ج.م)', num(i, 'threshold', c.threshold, '200000')) + fld('بتتحسب', sel(i, 'mode', COM_MODE, c.mode || 'above')) + '</div><div class="muted small">من صافي مبيعات الشهر (بعد الخصومات والمرتجعات) لكل القنوات.</div>'
    : c.t === 'target' ? '<div class="g2">' + fld('المكافأة (ج.م)', num(i, 'amount', c.amount)) + fld('التارجت في الشهر', num(i, 'target', c.target, '26')) + fld('وحدة التارجت', txt(i, 'unit', c.unit, 'يوم نزل فيه 5 بوستات', 'وحدة التارجت')) + fld('لو محققش التارجت', sel(i, 'rule', TGT_RULE, c.rule || 'all')) + '</div>'
    : c.t === 'per_unit' ? '<div class="g2">' + fld('السعر للوحدة', num(i, 'rate', c.rate)) + fld('الوحدة', txt(i, 'unit', c.unit, 'قطعة / بوست / ريل', 'الوحدة')) + '</div>'
    : '<div class="g2">' + fld('اليومية (ج.م)', num(i, 'rate', c.rate)) + '</div>') + '</fieldset>').join('') ||
    '<div class="muted small">مفيش بنود. اختار نموذج أو ضيف بند.</div>';
}
function openEmployee(id) {
  const e = id ? S.fin.emps.find(x => x.id === id) : null;
  const r = e || { employment: 'full', active: true };
  let plan = JSON.parse(JSON.stringify(planOf(e)));
  const linked = new Set(S.fin.emps.filter(x => x.member_id && x !== e).map(x => x.member_id));
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">' + (e ? 'بيانات الموظف' : 'موظف جديد') + '</b></div><div class="sb">' +
    '<label class="lb" for="mMem">عضو في الهب؟</label><select class="inp" id="mMem"><option value="">لا (ورشة، شحن، مساعد…)</option>' + S.team.filter(m => !linked.has(m.id)).map(m => '<option value="' + esc(m.id) + '"' + (r.member_id === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select>' +
    '<label class="lb" for="mName">الاسم</label><input class="inp" id="mName" dir="auto" maxlength="120" value="' + esc(r.name || '') + '" required>' +
    '<div class="g2"><div><label class="lb" for="mRole">الوظيفة</label><input class="inp" id="mRole" dir="auto" maxlength="80" value="' + esc(r.role || '') + '" list="roleList" placeholder="مثلًا: خدمة عملاء"></div>' +
    '<div><label class="lb" for="mEmp">نوع التعاقد</label><select class="inp" id="mEmp">' + opts(EMPLOY, r.employment) + '</select></div></div>' +
    '<datalist id="roleList">' + ['خدمة عملاء / مودريتور', 'مصمم/ة أزياء', 'باترونيست', 'خياط/ة', 'مسؤول مخزن وتغليف', 'مندوب شحن', 'صانع/ة محتوى', 'مصور/ة', 'مونتير', 'ميديا باير', 'مدير/ة عمليات'].map(x => '<option value="' + x + '">').join('') + '</datalist>' +
    '<div class="sectitle">نظام الحساب</div><div class="muted small">المرتب = مجموع البنود دي كل شهر. نموذج جاهز:</div>' +
    '<div class="chips presets">' + PLAN_PRESETS.map(([n], i) => '<button class="chip" data-pre="' + i + '">' + n + '</button>').join('') + '</div>' +
    '<div id="planBox"></div>' +
    '<div class="chips"><span class="muted small">ضيف بند:</span>' + Object.entries(PLAN_T).map(([k, n]) => '<button class="chip" data-add="' + k + '">+ ' + n + '</button>').join('') + '</div>' +
    '<div class="card pad paysum" id="planPrev" aria-live="polite"></div>' +
    '<label class="lb" for="mStart">تاريخ البداية</label><input class="inp" type="date" id="mStart" value="' + esc(r.start_date || '') + '">' +
    '<label class="boolrow"><input type="checkbox" id="mAct"' + (r.active ? ' checked' : '') + '><span><b>شغال حاليًا</b><span class="muted small">الموقوف مش بيدخل في مرتبات الشهور الجاية، وبيفضل في القديمة.</span></span></label>' +
    '<div class="alert bad hidden" id="mErr" role="alert"></div>' +
    '</div><div class="sf"><button class="btn pri" id="mSave">حفظ</button>' + (e ? '<button class="btn bad" id="mDel">' + ic('trash') + ' حذف</button>' : '') + '</div>');
  const ym = S.fin.ym, sales = finCalc([ym]).netSales;
  const preview = () => {
    const parts = plan.map(c => partCalc(c, sales, QTY_T[c.t] ? (c.t === 'target' ? c.target : 0) : 0));
    $('#planPrev').innerHTML = plan.length ? '<div class="muted small">مثال على ' + esc(ymName(ym)) + ' (مبيعات ' + plain(sales) + '' + (plan.some(c => c.t === 'target') ? '، والتارجت متحقق' : '') + '):</div>' +
      parts.map(p => '<div class="row"><span class="grow">' + esc(p.label) + (partNote(p) ? ' <span class="muted small">' + esc(partNote(p)) + '</span>' : '') + '</span><b>' + plain(p.amount) + '</b></div>').join('') +
      '<div class="row big"><span class="grow">الإجمالي</span><b>' + finMoney(parts.reduce((a, p) => a + p.amount, 0)) + '</b></div>' + (plan.some(c => c.t === 'per_unit' || c.t === 'daily') ? '<div class="muted small">البنود بالقطعة واليومية بتتحسب من العدد اللي هتدخله كل شهر.</div>' : '') : '';
  };
  const draw = () => { $('#planBox').innerHTML = planEditor(plan); preview(); };
  draw();
  $('#planBox').addEventListener('input', ev => { const t = ev.target, i = +t.dataset.i, k = t.dataset.k; if (!k || !plan[i]) return; plan[i][k] = t.classList.contains('num') ? toNum(t.value) : t.value; preview(); });
  $('#planBox').addEventListener('change', ev => { const t = ev.target; if (t.tagName === 'SELECT' && plan[+t.dataset.i]) { plan[+t.dataset.i][t.dataset.k] = t.value; preview(); } });
  $('#planBox').addEventListener('click', ev => { const b = ev.target.closest('[data-del]'); if (b) { plan.splice(+b.dataset.del, 1); draw(); } });
  $$('[data-pre]').forEach(b => b.onclick = () => {
    if (plan.length && !confirm('النموذج هيبدّل البنود الحالية. تكمل؟')) return;
    plan = JSON.parse(JSON.stringify(PLAN_PRESETS[+b.dataset.pre][1])); draw();
    const first = $('#planBox .num'); if (first) first.focus();
  });
  $$('[data-add]').forEach(b => b.onclick = () => { const t = b.dataset.add; plan.push(JSON.parse(JSON.stringify(PLAN_PRESETS.find(p => p[1][p[1].length - 1].t === t)[1].slice(-1)[0]))); draw(); const n = $$('#planBox .pcomp'); if (n.length) n[n.length - 1].scrollIntoView({ block: 'nearest' }); });
  $('#x').onclick = closeSheet;
  $('#mMem').onchange = ev => { const m = S.teamMap[ev.target.value]; if (m) { $('#mName').value = m.name; if (!$('#mRole').value && m.title) $('#mRole').value = m.title; } };
  $('#mSave').onclick = async () => {
    const name = $('#mName').value.trim(), err = m => { $('#mErr').textContent = m; $('#mErr').classList.remove('hidden'); };
    if (!name) return err('اكتب الاسم');
    const bad = plan.find(c => (c.t === 'target' && !(+c.target > 0)) || (c.t === 'commission' && !(+c.pct > 0)));
    if (bad) return err(bad.t === 'target' ? 'حدّد رقم التارجت في «' + (bad.label || PLAN_T.target) + '»' : 'حدّد النسبة في «' + (bad.label || PLAN_T.commission) + '»');
    const clean = plan.map(c => Object.assign({}, c, { label: (c.label || '').trim() || PLAN_T[c.t] }));
    const com = clean.find(c => c.t === 'commission');
    const d = { member_id: $('#mMem').value || null, name, role: $('#mRole').value.trim() || null, employment: $('#mEmp').value, pay_plan: clean,
      base_salary: planFixed(clean), allowances: 0, commission_rate: com ? Math.min(100, +com.pct || 0) : 0, start_date: $('#mStart').value || null, active: $('#mAct').checked };
    $('#mSave').disabled = true;
    if (await finSave(e ? sb.from('hq_fin_employees').update(d).eq('id', e.id) : sb.from('hq_fin_employees').insert(d), 'تم الحفظ')) closeSheet(); else $('#mSave').disabled = false;
  };
  const del = $('#mDel'); if (del) del.onclick = async () => {
    const n = S.fin.pay.filter(p => p.employee_id === e.id).length;
    if (!confirm(n ? 'الموظف ده ليه ' + n + ' مرتب مسجل وهيتحذفوا معاه من القوائم القديمة. الأفضل توقفه بدل الحذف. تحذف برضه؟' : 'حذف الموظف؟')) return;
    if (await finSave(sb.from('hq_fin_employees').delete().eq('id', e.id), 'اتحذف')) closeSheet();
  };
}
function openPayLine(id) {
  const r = S.fin.pay.find(x => x.id === id); if (!r) return;
  const e = S.fin.emps.find(x => x.id === r.employee_id), ym = ymOf(r.period), plan = planOf(e);
  const locked = r.status === 'paid' || !plan.length;           // paid lines keep what was paid
  let parts = locked ? (Array.isArray(r.parts) && r.parts.length ? r.parts : [{ t: 'fixed', label: 'الأساسي', amount: +r.base || 0 }].concat(+r.commission ? [{ t: 'commission', label: 'عمولة', amount: +r.commission }] : [])) : buildParts(plan, ym, r.parts);
  const X = [['overtime', 'أوفر تايم'], ['bonus', 'بونص / حافز'], ['deductions', 'جزاءات وخصومات'], ['absence_days', 'أيام غياب بدون إذن'], ['advances', 'سلف تتخصم']];
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><span class="row grow">' + empAv(e) + '<b>' + esc(empName(e)) + ' · ' + esc(ymName(ym)) + '</b></span></div><div class="sb">' +
    '<div class="sectitle">المستحق حسب نظام الحساب</div>' + (locked && r.status === 'paid' ? '<div class="muted small">المرتب ده اتصرف، فالبنود ثابتة زي ما اتصرفت.</div>' : '') +
    parts.map((p, i) => '<div class="card pad prt"><div class="row"><b class="grow">' + esc(p.label) + '</b><b id="pa_' + i + '">' + plain(p.amount) + '</b></div><div class="muted small" id="pn_' + i + '">' + esc(partNote(p)) + '</div>' +
      (!locked && QTY_T[p.t] ? '<label class="lb" for="pq_' + i + '">' + esc(qtyLabel(plan[i])) + '</label>' + numInp('pq_' + i, p.qty || '') : '') + '</div>').join('') +
    '<div class="sectitle">إضافات وخصومات الشهر</div><div class="g2">' + X.map(([k, l]) => '<div><label class="lb" for="p_' + k + '">' + l + '</label>' + numInp('p_' + k, +r[k] || '') + '</div>').join('') + '</div>' +
    '<div class="card pad paysum" aria-live="polite" id="pSum"></div>' +
    '<div class="g2"><div><label class="lb" for="pSt">الحالة</label><select class="inp" id="pSt">' + opts(PAY_ST, r.status) + '</select></div>' +
    '<div><label class="lb" for="pMeth">طريقة الصرف</label><select class="inp" id="pMeth"><option value="">—</option>' + opts(PAY_METHODS, r.method) + '</select></div></div>' +
    '<label class="lb" for="pNote">ملاحظة</label><textarea class="inp" id="pNote" dir="auto" maxlength="500">' + esc(r.note || '') + '</textarea>' +
    '</div><div class="sf"><button class="btn pri" id="pSave">حفظ</button><button class="btn bad" id="pDel">' + ic('trash') + ' حذف من الشهر</button></div>');
  $('#x').onclick = closeSheet;
  const sales = finCalc([ym]).netSales;
  const read = () => {
    if (!locked) parts = plan.map((c, i) => partCalc(c, sales, QTY_T[c.t] ? toNum(($('#pq_' + i) || {}).value) : 0));
    return Object.assign(partsTotals(parts), locked ? { allowances: +r.allowances || 0 } : {}, Object.fromEntries(X.map(([k]) => [k, Math.min(k === 'absence_days' ? 31 : Infinity, Math.max(0, toNum($('#p_' + k).value)))])));
  };
  const draw = () => {
    const d = read(), c = payCalc(d);
    parts.forEach((p, i) => { $('#pa_' + i).textContent = plain(p.amount); $('#pn_' + i).textContent = partNote(p); });
    $('#pSum').innerHTML = '<div class="row"><span class="grow">إجمالي المستحق</span><b>' + finMoney(c.earn) + '</b></div>' + (c.absence ? '<div class="row"><span class="grow">خصم الغياب (الثابت ÷ 30 × الأيام)</span><b class="badc">−' + plain(c.absence) + '</b></div>' : '') + '<div class="row"><span class="grow">تكلفة على البراند</span><b>' + finMoney(c.cost) + '</b></div><div class="row big"><span class="grow">الصافي للموظف</span><b>' + finMoney(c.net) + '</b></div>';
  };
  $$('.sb .num').forEach(i => i.addEventListener('input', draw)); draw();
  $('#pSave').onclick = async () => {
    const d = Object.assign(read(), { parts, status: $('#pSt').value, method: $('#pMeth').value || null, note: $('#pNote').value.trim() || null, updated_at: new Date().toISOString() });
    if (locked) { delete d.base; delete d.commission; delete d.allowances; delete d.parts; }
    if (d.status === 'paid' && !r.paid_on) d.paid_on = today();
    if (d.status !== 'paid') d.paid_on = null;
    // the cash row follows account_id first, so a new payment method has to move the account too
    if (d.method && d.method !== r.method && S.fin.accts.length && accOf(methodAcc(d.method))) d.account_id = methodAcc(d.method);
    $('#pSave').disabled = true;
    if (await finSave(sb.from('hq_fin_payroll').update(d).eq('id', r.id), 'تم الحفظ')) closeSheet(); else $('#pSave').disabled = false;
  };
  $('#pDel').onclick = async () => { if (!confirm('حذف السطر ده من مرتبات الشهر؟')) return; if (await finSave(sb.from('hq_fin_payroll').delete().eq('id', r.id), 'اتحذف')) closeSheet(); };
}
function openPayDialog(ids) {
  const rows = S.fin.pay.filter(p => ids.includes(p.id)), tot = rows.reduce((a, r) => a + payCalc(r).net, 0);
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">تأكيد الصرف</b></div><div class="sb">' +
    '<p>هيتسجل صرف <b>' + rows.length + '</b> ' + (rows.length === 1 ? 'مرتب' : 'مرتبات') + ' بإجمالي <b>' + finMoney(tot) + '</b>.</p>' +
    '<div class="g2"><div><label class="lb" for="dDate">تاريخ الصرف</label><input class="inp" type="date" id="dDate" value="' + today() + '"></div>' +
    (S.fin.accts.length ? '<div><label class="lb" for="dAcc">اتصرف من</label><select class="inp" id="dAcc">' + accOptions('instapay') + '</select></div></div>' + '<div class="muted small">بيتسجل تلقائي في التدفق النقدي بالصافي بعد السلف والخصومات.</div>'
      : '<div><label class="lb" for="dMeth">طريقة الصرف</label><select class="inp" id="dMeth">' + opts(PAY_METHODS, 'instapay') + '</select></div></div>') +
    '</div><div class="sf"><button class="btn ok" id="dGo">' + ic('check') + ' تأكيد الصرف</button><button class="btn ghost" id="dNo">إلغاء</button></div>');
  $('#x').onclick = closeSheet; $('#dNo').onclick = closeSheet;
  $('#dGo').onclick = async () => { $('#dGo').disabled = true; if (await finSave(sb.from('hq_fin_payroll').update(Object.assign({ status: 'paid', paid_on: $('#dDate').value || today(), updated_at: new Date().toISOString() }, $('#dAcc') ? (a => ({ account_id: a.id, method: ACC_METHOD[a.type] || 'bank' }))(accOf($('#dAcc').value)) : { method: $('#dMeth').value })).in('id', ids), 'اتسجل الصرف')) closeSheet(); else $('#dGo').disabled = false; };
  $('#dDate').max = today();
}
function openBonus(rows) {
  if (!rows.length) return toast('كل مرتبات الشهر اتصرفت');
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">بونص أو عيدية للكل</b></div><div class="sb">' +
    '<p class="muted small">بيتضاف على البونص لكل المرتبات اللي لسه متصرفتش (' + rows.length + '). مناسب لعيدية الفطر والأضحى أو حافز موسم البلاك فرايداي.</p>' +
    '<div class="seg" role="radiogroup" aria-label="نوع البونص"><button role="radio" aria-checked="true" class="on" data-bk="fixed">مبلغ ثابت</button><button role="radio" aria-checked="false" data-bk="pct">نسبة من الأساسي</button></div>' +
    '<label class="lb" for="bVal" id="bLbl">المبلغ لكل موظف (ج.م)</label>' + numInp('bVal', '') +
    '</div><div class="sf"><button class="btn pri" id="bGo">إضافة</button></div>');
  let kind = 'fixed';
  $('#x').onclick = closeSheet;
  $$('[data-bk]').forEach(b => b.onclick = () => { kind = b.dataset.bk; $$('[data-bk]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); }); $('#bLbl').textContent = kind === 'fixed' ? 'المبلغ لكل موظف (ج.م)' : 'النسبة من المرتب الأساسي (%)'; });
  $('#bGo').onclick = async () => {
    const n = toNum($('#bVal').value); if (!(n > 0)) return $('#bVal').focus();
    $('#bGo').disabled = true;
    const res = await Promise.all(rows.map(r => sb.from('hq_fin_payroll').update({ bonus: Math.round((+r.bonus || 0) + (kind === 'fixed' ? n : (+r.base || 0) * n / 100)), updated_at: new Date().toISOString() }).eq('id', r.id)));
    if (res.some(x => x.error)) toast('بعض السطور ماتحفظتش', 3000); else toast('اتضاف البونص', 1200);
    await loadFin(true); closeSheet(); renderAll();
  };
}
function openSlip(id) {
  const r = S.fin.pay.find(x => x.id === id); if (!r) return;
  const e = S.fin.emps.find(x => x.id === r.employee_id), c = payCalc(r);
  const line = (l, n, sign) => +n ? '<tr><th scope="row">' + l + '</th><td class="n">' + (sign || '') + plain(n) + '</td></tr>' : '';
  sheet('<div class="sh noprint"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">قسيمة المرتب</b><button class="btn sm" id="slPrint">' + ic('printer') + ' طباعة / PDF</button></div><div class="sb"><div class="slip">' +
    '<div class="slip-h"><img class="lg-dk" src="assets/muhra-logo.png" alt="Muhra"><div><b>قسيمة مرتب</b><span>' + esc(ymName(ymOf(r.period))) + '</span></div></div>' +
    '<dl class="facts"><dt>الاسم</dt><dd>' + esc(empName(e)) + '</dd>' + (e && e.role ? '<dt>الوظيفة</dt><dd>' + esc(e.role) + '</dd>' : '') + '<dt>الحالة</dt><dd>' + PAY_ST[r.status] + (r.paid_on ? ' · ' + r.paid_on : '') + (r.method ? ' · ' + PAY_METHODS[r.method] : '') + '</dd></dl>' +
    '<table class="tb slip-t"><tbody><tr class="sec"><th colspan="2">المستحقات</th></tr>' + (Array.isArray(r.parts) && r.parts.length ? r.parts.map(p => +p.amount ? '<tr><th scope="row">' + esc(p.label) + (partNote(p) ? '<div class="muted small">' + esc(partNote(p)) + '</div>' : '') + '</th><td class="n">' + plain(p.amount) + '</td></tr>' : '').join('') : line('المرتب الأساسي', r.base) + line('عمولة', r.commission)) +
    line('بدلات', r.allowances) + line('أوفر تايم', r.overtime) + line('بونص / حافز', r.bonus) +
    '<tr class="sub"><th scope="row">إجمالي المستحقات</th><td class="n">' + plain(c.earn) + '</td></tr><tr class="sec"><th colspan="2">الاستقطاعات</th></tr>' +
    line('جزاءات وخصومات', r.deductions, '−') + line('غياب ' + (+r.absence_days) + ' يوم', c.absence, '−') + line('سلف', r.advances, '−') +
    '<tr class="grand"><th scope="row">الصافي</th><td class="n">' + plain(c.net) + ' ج.م</td></tr></tbody></table>' +
    (r.note ? '<p class="small">' + esc(r.note) + '</p>' : '') + '<div class="slip-sign"><span>توقيع الموظف</span><span>توقيع الإدارة</span></div></div></div>');
  $('#x').onclick = closeSheet;
  $('#slPrint').onclick = () => { document.body.classList.add('print-slip'); window.print(); };
}
window.addEventListener('afterprint', () => document.body.classList.remove('print-slip'));

VIEWS.finance = viewFinance; VIEWS.expenses = viewExpenses; VIEWS.payroll = viewPayroll;
