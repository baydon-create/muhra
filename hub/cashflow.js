'use strict';
/* Cash flow (admins only). One ledger, hq_fin_cash, holds every money movement against a money account (hq_fin_accounts):
     expenses  -> written by a database trigger on hq_fin_expenses (one row per expense, on the day it was spent)
     payroll   -> written by a trigger on hq_fin_payroll when a line is marked paid (net pay, on the pay day)
     Shopify   -> written by the shopify-sales edge function, one row per successful payment or refund
     the rest  -> typed in here: owner money, loans, transfers between accounts, staff advances, tax, recounts
   Rows from expenses, payroll and Shopify are read-only here; change them at their source.
   (supabase/migrations/20261210_hq_finance_cashflow.sql) */

const ACC_T = { cash: 'خزنة كاش', bank: 'حساب بنكي', instapay: 'InstaPay', wallet: 'محفظة موبايل', gateway: 'بوابة دفع (لسه متحوّلش)', courier: 'شركة شحن (تحصيل COD)', clearing: 'حساب وسيط' };
const IN_TRANSIT = new Set(['gateway', 'courier', 'clearing']);   // money that is ours but not in hand yet
const CASH_K = {
  sale_receipt: { n: 'تحصيل مبيعات', d: 1, sec: 'op' },
  other_income: { n: 'إيراد تاني', d: 1, sec: 'op' },
  refund: { n: 'رد فلوس لعميل', d: -1, sec: 'op' },
  expense: { n: 'مصروف', d: -1, sec: 'op' },
  payroll: { n: 'مرتبات', d: -1, sec: 'op' },
  advance: { n: 'سلفة موظف', d: -1, sec: 'op' },
  tax: { n: 'ضرائب ورسوم حكومية', d: -1, sec: 'op' },
  other_out: { n: 'منصرف تاني', d: -1, sec: 'op' },
  owner_in: { n: 'ضخ فلوس من صاحب البراند', d: 1, sec: 'fin' },
  owner_out: { n: 'سحب لصاحب البراند', d: -1, sec: 'fin' },
  loan_in: { n: 'قرض أو تمويل', d: 1, sec: 'fin' },
  loan_repay: { n: 'سداد قرض', d: -1, sec: 'fin' },
  transfer: { n: 'تحويل بين الحسابات', d: 0, sec: 'tr' },
  adjustment: { n: 'تسوية رصيد (جرد)', d: 0, sec: 'adj' }
};
const IN_KINDS = ['sale_receipt', 'other_income', 'owner_in', 'loan_in'];
const OUT_KINDS = ['owner_out', 'loan_repay', 'advance', 'tax', 'refund', 'other_out'];
const INVEST_CATS = new Set(['equipment']);   // long-lived purchases: investing, not operating
const SRC_N = { shopify: 'Shopify', expense: 'المصروفات', payroll: 'المرتبات', manual: 'يدوي' };
const FEE_CATS = ['cod', 'shipping', 'gateway', 'misc'];
const ACC_METHOD = { cash: 'cash', bank: 'bank', instapay: 'instapay', wallet: 'wallet' };   // account type -> payment method column
const DEFAULT_GW = g => { const s = g.toLowerCase(); return /cash on delivery|\bcod\b/.test(s) ? 'cod' : /paymob|card|visa|valu|fawry|kashier|accept/.test(s) ? 'paymob' : s === 'cash' ? 'cash' : /instapay/.test(s) ? 'instapay' : /wallet|vodafone/.test(s) ? 'wallet' : /bank/.test(s) ? 'bank' : 'manual'; };

const methodAcc = m => ({ cash: 'cash', instapay: 'instapay', wallet: 'wallet' })[m] || 'bank';
const accOf = id => (S.fin.accts || []).find(a => a.id === id);
const accName = id => { const a = accOf(id); return a ? a.name : 'حساب محذوف'; };
const activeAccts = keep => (S.fin.accts || []).filter(a => a.active || a.id === keep);
const accOptions = (sel, filter) => activeAccts(sel).filter(filter || (() => true)).map(a => '<option value="' + esc(a.id) + '"' + (a.id === sel ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('');
const lastDay = ym => ym + '-' + pad(new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate());
const dayBefore = d => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - 1); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); };

/* Supabase hands back at most 1000 rows per call: read the ledger in pages. */
async function loadCash() {
  const out = [];
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await sb.from('hq_fin_cash').select('*').order('txn_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(from, from + 999);
    if (error) return { error };
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return { data: out };
}

/* ───────── MATH ───────── */
/* A row counts from its account's opening date on; the opening balance stands for everything before. */
function counted(r) { const a = accOf(r.account_id); return !a || r.txn_date >= String(a.opening_date || '0000'); }
function balanceAt(accId, day) {
  const a = accOf(accId); if (!a) return 0;
  const od = String(a.opening_date || '0000');
  if (day < od) return 0;
  return (+a.opening_balance || 0) + S.fin.cash.reduce((s, r) => s + (r.account_id === accId && r.txn_date >= od && r.txn_date <= day ? +r.amount || 0 : 0), 0);
}
const totalAt = day => (S.fin.accts || []).reduce((s, a) => s + balanceAt(a.id, day), 0);
function cashCalc(months) {
  const st = finStart(); months = months.filter(m => m >= st);
  const o = { months, rows: [], op: { in: {}, cats: {}, payroll: 0, advance: 0, tax: 0, other_out: 0, other_income: 0, refund: 0 }, inv: {}, fin: { owner_in: 0, owner_out: 0, loan_in: 0, loan_repay: 0 }, adj: 0, transfers: 0, inflow: 0, outflow: 0 };
  if (!months.length) { o.from = st + '-01'; o.to = o.from; o.opening = o.closing = o.openings = o.opNet = o.invNet = o.finNet = o.net = 0; return o; }
  const set = new Set(months);
  o.from = months[0] + '-01'; o.to = lastDay(months[months.length - 1]);   // month end, so rows dated later this month still count
  o.rows = S.fin.cash.filter(r => set.has(ymOf(r.txn_date)) && counted(r));
  o.rows.forEach(r => {
    const a = +r.amount || 0;
    if (r.kind === 'transfer') { o.transfers += Math.max(0, a); return; }
    if (r.kind === 'adjustment') { o.adj += a; return; }
    if (a > 0) o.inflow += a; else o.outflow -= a;
    if (r.kind === 'sale_receipt') { const k = r.channel || 'other'; o.op.in[k] = (o.op.in[k] || 0) + a; }
    else if (r.kind === 'expense') { const k = ECM[r.category] ? r.category : 'misc'; if (INVEST_CATS.has(k)) o.inv[k] = (o.inv[k] || 0) + a; else o.op.cats[k] = (o.op.cats[k] || 0) + a; }
    else if (o.fin[r.kind] != null) o.fin[r.kind] += a;
    else if (o.op[r.kind] != null) o.op[r.kind] += a;
    else o.op.other_out += a;
  });
  o.receipts = Object.values(o.op.in).reduce((s, n) => s + n, 0);
  o.opNet = o.receipts + o.op.other_income + o.op.refund + Object.values(o.op.cats).reduce((s, n) => s + n, 0) + o.op.payroll + o.op.advance + o.op.tax + o.op.other_out;
  o.invNet = Object.values(o.inv).reduce((s, n) => s + n, 0);
  o.finNet = o.fin.owner_in + o.fin.owner_out + o.fin.loan_in + o.fin.loan_repay;
  o.net = o.opNet + o.invNet + o.finNet + o.adj;
  // opening balances of accounts that start inside the period count as money brought in, not as movement
  o.openings = (S.fin.accts || []).filter(a => a.opening_date >= o.from && a.opening_date <= o.to).reduce((s, a) => s + (+a.opening_balance || 0), 0);
  o.opening = totalAt(dayBefore(o.from));
  o.closing = totalAt(o.to);
  o.check = Math.round((o.opening + o.openings + o.net - o.closing) * 100) / 100;   // 0 when every movement is accounted for
  o.transit = (S.fin.accts || []).filter(a => IN_TRANSIT.has(a.type)).reduce((s, a) => s + balanceAt(a.id, o.to), 0);
  return o;
}

/* ───────── VIEW ───────── */
S.fin.cfAcc = ''; S.fin.cfDir = ''; S.fin.cfQ = ''; S.fin.cfMore = 0;
function viewCashflow(v) {
  if (!finGate(v)) return;
  const f = S.fin;
  if (f.cashMissing) {
    v.innerHTML = '<div class="card pad fin-setup"><b>التدفق النقدي محتاج تجهيز قاعدة البيانات</b><p class="muted small">شغّل ملف <code dir="ltr">supabase/migrations/20261210_hq_finance_cashflow.sql</code> على Supabase مرة واحدة.</p><button class="btn sm" id="finRetry">' + ic('repeat') + ' جرّب تاني</button></div>';
    $('#finRetry').onclick = () => { S.fin.loaded = false; renderAll(); };
    return;
  }
  autoSyncShopify();
  const cur = periodMonths(f.ym, f.period), c = cashCalc(cur), p = cashCalc(prevPeriod(f.ym, f.period));
  const acts = '<button class="btn sm pri" id="cfAdd">' + ic('plus') + ' حركة فلوس</button>' +
    '<button class="btn sm" id="cfTr">' + ic('repeat') + '<span class="hm"> تحويل</span></button>' +
    '<button class="btn sm" id="cfAcc">' + ic('wallet') + ' الحسابات والأرصدة</button>' +
    '<button class="btn sm ghost" id="cfCsv" aria-label="تحميل CSV">' + ic('download') + '<span class="hm">CSV</span></button>' +
    '<button class="btn sm ghost" id="cfPrint" aria-label="طباعة أو PDF">' + ic('printer') + '<span class="hm">طباعة</span></button>';
  const burn = runway(c);
  v.innerHTML = '<div class="print-only fin-ph"><b>Muhra · قائمة التدفق النقدي</b><span>' + esc(periodName(f.ym, f.period)) + '</span></div>' + finBar(true, acts) + shopifyStatus() +
    startNote() + unmappedNote() +
    '<div class="kpis k4 fin-kpis">' +
      fkpi('الرصيد آخر الفترة', finMoney(c.closing), (c.transit ? 'منه ' + finMoney(c.transit, false) + ' لسه في الطريق' : 'كله في إيدك') , c.closing < 0 ? 'neg' : '') +
      fkpi('صافي حركة الفلوس', finMoney(c.net), delta(c.net, p.net) + ' <span>داخل ' + plain(c.inflow) + ' · خارج ' + plain(c.outflow) + '</span>', c.net < 0 ? 'neg' : 'pos') +
      fkpi('التدفق من التشغيل', finMoney(c.opNet), delta(c.opNet, p.opNet) + ' <span>المبيعات ناقص كل المصاريف</span>', c.opNet < 0 ? 'neg' : 'pos') +
      fkpi(burn.label, burn.value, burn.sub, burn.cls) +
    '</div>' +
    accountCards(c) + pipelineCard() +
    '<div class="fin-grid cf-grid">' + cashTrend(f.period === 'm' ? f.ym : cur[cur.length - 1]) + profitVsCash(cur, c) + '</div>' +
    cashTable(c, p) + cashLedger(c);
  bindFinBar(v, true);
  $('#cfAdd').onclick = () => openCashMove();
  $('#cfTr').onclick = () => openCashMove(null, { type: 'transfer' });
  $('#cfAcc').onclick = openAccounts;
  $('#cfPrint').onclick = () => window.print();
  $('#plSync').onclick = () => syncShopify();
  const um = $('#cfMap', v); if (um) um.onclick = openAccounts;
  $$('[data-pipe]', v).forEach(b => b.onclick = () => openPipe(b.dataset.pipe));
  const sz = $('#cfZero', v); if (sz) sz.onclick = startFromZero;
  const ss = $('#cfSet', v); if (ss) ss.onclick = openAccounts;
  $('#cfCsv').onclick = () => csvDownload('muhra-cashflow-' + cur[0] + (cur.length > 1 ? '_' + cur[cur.length - 1] : '') + '.csv',
    [['التاريخ', 'الحساب', 'النوع', 'البند', 'القناة', 'المبلغ', 'المصدر', 'الجهة / الأوردر', 'ملاحظة']].concat(c.rows.slice().sort((a, b) => a.txn_date < b.txn_date ? -1 : 1).map(r => [r.txn_date, accName(r.account_id), (CASH_K[r.kind] || {}).n || r.kind, r.category ? (r.category === 'payroll' ? 'مرتبات' : (ECM[r.category] || ECM.misc).n) : '', r.channel ? CHANNELS[r.channel] || r.channel : '', +r.amount, SRC_N[r.source] || r.source, r.counterparty || '', r.note || ''])));
  $$('[data-acc]', v).forEach(b => b.onclick = () => { f.cfAcc = f.cfAcc === b.dataset.acc ? '' : b.dataset.acc; f.cfMore = 0; renderAll(); const l = $('#cfLedger'); if (l) l.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $$('[data-settle]', v).forEach(b => b.onclick = () => { openCashMove(null, { type: 'transfer', account_id: b.dataset.settle, to: 'bank', amount: Math.max(0, balanceAt(b.dataset.settle, today())) }); });
  $$('[data-cdir]', v).forEach(b => b.onclick = () => { f.cfDir = b.dataset.cdir; f.cfMore = 0; renderAll(); });
  const fa = $('#cfFAcc', v); if (fa) fa.onchange = () => { f.cfAcc = fa.value; f.cfMore = 0; renderAll(); };
  const q = $('#cfQ', v); if (q) q.oninput = e => { f.cfQ = e.target.value; clearTimeout(S._cfq); S._cfq = setTimeout(() => { renderAll(); const x = $('#cfQ'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 300); };
  const more = $('#cfMore', v); if (more) more.onclick = () => { f.cfMore += 1; renderAll(); };
  $$('[data-cash]', v).forEach(b => b.onclick = () => openCashRow(b.dataset.cash));
}

function runway(c) {
  // average operating + investing cash burn over the last 3 full months (or what exists since the books start)
  // a month the balances started part-way through is not a full month
  const first = (S.fin.accts || []).map(a => String(a.opening_date || '')).sort()[0] || '';
  const end = ymAdd(thisYm(), -1), ms = [ymAdd(end, -2), ymAdd(end, -1), end].filter(m => m >= finStart() && m + '-01' >= first);
  if (!ms.length) return { label: 'المتوسط الشهري', value: '—', sub: 'محتاج شهر كامل على الأقل', cls: 'txt' };
  const tot = ms.reduce((s, m) => { const x = cashCalc([m]); return s + x.opNet + x.invNet; }, 0) / ms.length;
  if (tot >= 0) return { label: 'المتوسط الشهري', value: finMoney(tot), sub: 'التشغيل بيجيب كاش (آخر ' + ms.length + (ms.length === 1 ? ' شهر)' : ' شهور)'), cls: 'pos' };
  const cash = totalAt(today()), months = cash > 0 ? cash / -tot : 0;
  return { label: 'الفلوس تكفي', value: cash > 0 ? (Math.round(months * 10) / 10) + ' شهر' : 'خلصت', sub: 'بمعدل حرق ' + plain(-tot) + ' ج.م في الشهر', cls: months < 3 ? 'neg' : months < 6 ? 'warnk' : '' };
}

/* Until opening balances are set, the page asks where to start. */
const balancesUnset = () => (S.fin.accts || []).length && S.fin.accts.every(a => !+a.opening_balance && String(a.opening_date) === finStart() + '-01');
function startNote() {
  if (!balancesUnset()) return '';
  return '<div class="card pad cf-start noprint"><div class="fh">' + ic('wallet') + ' <b>ابدأ الأرصدة</b></div>' +
    '<p class="small">لسه محددتش كان معاك كام في كل حساب. اختار:</p>' +
    '<div class="row wrap"><button class="btn pri" id="cfZero">' + ic('check') + ' ابدأ من صفر النهارده</button><button class="btn" id="cfSet">' + ic('pen') + ' اكتب الرصيد الحقيقي لكل حساب</button></div>' +
    '<p class="muted small">"من صفر النهارده": كل الحسابات تبدأ بصفر من ' + esc(fmtDay(today())) + '، واللي قبل كده ميتحسبش في الأرصدة. قائمة الأرباح والخسائر مش بتتأثر.</p></div>';
}
async function startFromZero() {
  const d = today();
  if (!confirm('كل الحسابات هتبدأ برصيد صفر من النهارده (' + d + '). أي حركة قبل كده مش هتتحسب في الأرصدة. تكمل؟')) return;
  const { error } = await sb.from('hq_fin_accounts').update({ opening_balance: 0, opening_date: d }).in('id', S.fin.accts.map(a => a.id));
  if (error) { console.error(error); return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
  closeSheet(); S.fin.ym = thisYm(); S.fin.period = 'm';
  await loadFin(true); renderAll(); toast('الأرصدة بدأت من صفر النهارده', 1800);
}
function unmappedNote() {
  const gws = (S.fin.cfg.gateways || []).filter(g => !(S.fin.cfg.gateway_map || {})[g] && DEFAULT_GW(g) === 'manual');
  const bal = balanceAt('manual', today());
  if (!gws.length && !bal) return '';
  return '<div class="alert info noprint">' + ic('alert') + ' فيه مدفوعات Shopify بطريقة "' + esc(gws.join('، ') || 'يدوي') + '" نازلة في حساب وسيط (' + finMoney(bal, false) + '). <button class="linkbtn" id="cfMap">حدد الحساب اللي بتدخل فيه فعلًا</button></div>';
}

/* Shopify orders whose money isn't in an account yet (open = not archived). Archived orders are paid and collected. */
const PIPE = {
  in_delivery: { n: 'في التوصيل', d: 'اتشحنت ولسه متحصلتش من شركة الشحن', cls: 'warn' },
  to_ship: { n: 'لسه متشحنتش', d: 'أوردرات دفع عند الاستلام، محدش جهّزها لسه', cls: '' },
  paid_unshipped: { n: 'مدفوعة ومتجهزتش', d: 'العميل دفع (الفلوس معانا) والأوردر لسه متجهزش للشحن', cls: 'ok' }
};
const pipeOld = o => o.date < (d => { d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10); })(new Date());
/* Only orders placed since the books start count; older open orders are ignored everywhere. */
function pipeBucket(k) {
  const st = finStart() + '-01', orders = (((S.fin.cfg.cash_pipeline || {})[k] || {}).orders || []).filter(o => o.date >= st);
  return { n: orders.length, amount: Math.round(orders.reduce((s, o) => s + (+o.amount || 0), 0) * 100) / 100, orders };
}
function pipelineCard() {
  const pl = S.fin.cfg.cash_pipeline; if (!pl) return '';
  const cells = Object.entries(PIPE).map(([k, m]) => {
    const b = pipeBucket(k), old = b.orders.filter(pipeOld);
    return '<button class="card pipe ' + m.cls + '" data-pipe="' + k + '"' + (b.n ? '' : ' disabled') + '><span class="an">' + m.n + '</span><span class="at">' + m.d + '</span><b class="ab">' + finMoney(b.amount) + '</b><span class="ad">' + b.n + ' أوردر' + (old.length ? ' · <span class="neg">' + old.length + ' أقدم من شهر</span>' : '') + '</span></button>';
  }).join('');
  const due = pipeBucket('in_delivery').amount + pipeBucket('to_ship').amount;
  return '<div class="card pad pipe-box"><div class="fh">' + ic('bag') + ' <b>فلوس جاية من Shopify</b><span class="muted small">مش محسوبة في الأرصدة لحد ما تتحصّل · ' + finMoney(due, false) + ' متوقع</span></div><div class="pipe-grid">' + cells + '</div>' +
    '<div class="muted small">الأوردر المؤرشف = اتدفع واتحصّل. لما تعلّم الأوردر مدفوع في Shopify، فلوسه بتنزل في الحساب لوحدها. آخر تحديث ' + fmtTime(pl.at) + '.</div></div>';
}
function openPipe(k) {
  const b = pipeBucket(k);
  const rows = b.orders.slice().sort((x, y) => x.date < y.date ? -1 : 1), ship = k === 'in_delivery';
  const title = PIPE[k].n;
  const note = PIPE[k].d + '. الأوردرات الأقدم من شهر غالبًا محتاجة متابعة: اتحصّلت ومتعلّمتش مدفوعة، أو رجعت ومتلغتش.';
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">' + title + ' · ' + b.n + ' أوردر</b></div><div class="sb">' +
    '<p class="muted small">' + note + '</p>' +
    '<div class="tscroll"><table class="pl"><thead><tr><th scope="col">الأوردر</th><th scope="col">اتعمل</th>' + (ship ? '<th scope="col">اتشحن</th>' : '') + '<th scope="col">الدفع</th><th scope="col" class="n">المبلغ</th></tr></thead><tbody>' +
    rows.map(o => '<tr' + (pipeOld(o) ? ' class="old"' : '') + '><th scope="row">' + esc(o.name) + (pipeOld(o) ? ' <span class="pill badp">قديم</span>' : '') + '</th><td>' + esc(o.date) + '</td>' + (ship ? '<td>' + esc(o.shipped || '') + '</td>' : '') + '<td dir="auto" class="small">' + esc(o.gateway || '—') + '</td><td class="n">' + finMoney(o.amount, false) + '</td></tr>').join('') +
    '<tr class="total"><th scope="row" colspan="' + (ship ? 4 : 3) + '">الإجمالي</th><td class="n">' + finMoney(b.amount, false) + '</td></tr></tbody></table></div></div>');
  $('#x').onclick = closeSheet;
}
function accountCards(c) {
  const f = S.fin, list = activeAccts().concat((f.accts || []).filter(a => !a.active && balanceAt(a.id, c.to)));
  const uniq = [...new Map(list.map(a => [a.id, a])).values()].sort((a, b) => (a.sort || 0) - (b.sort || 0));
  return '<div class="acc-grid" role="list">' + uniq.map(a => {
    const bal = balanceAt(a.id, c.to), from = balanceAt(a.id, dayBefore(c.from)), tr = IN_TRANSIT.has(a.type);
    return '<div role="listitem" class="accw"><button class="card acc' + (f.cfAcc === a.id ? ' on' : '') + (tr ? ' tr' : '') + '" data-acc="' + esc(a.id) + '" aria-pressed="' + (f.cfAcc === a.id) + '" aria-label="' + esc(a.name) + ': اعرض حركته">' +
      '<span class="an">' + esc(a.name) + '</span><span class="at">' + esc(ACC_T[a.type] || a.type) + '</span>' +
      '<b class="ab">' + finMoney(bal) + '</b><span class="ad">' + (bal - from ? (bal - from > 0 ? '▲ ' : '▼ ') + plain(Math.abs(bal - from)) + ' في الفترة' : 'مفيش حركة') + '</span>' +
    '</button>' + (tr && bal > 0 ? '<button class="chip settle noprint" data-settle="' + esc(a.id) + '">' + ic('repeat', 12) + ' اتحوّل للبنك</button>' : '') + '</div>';
  }).join('') + '</div>';
}

function cashTrend(endYm) {
  const months = Array.from({ length: 6 }, (_, i) => ymAdd(endYm, i - 5)).filter(m => m >= finStart()), n = months.length;
  if (!n) return '';
  const d = months.map(m => { const x = cashCalc([m]); return { m, in: x.inflow, out: x.outflow, bal: x.closing }; });
  const hi = Math.max(1, ...d.map(x => Math.max(x.in, x.out, x.bal))), lo = Math.min(0, ...d.map(x => x.bal));
  const W = 600, H = 210, pt = 12, pb = 30, ch = H - pt - pb, cw = W / n, y = v => pt + (hi - v) / (hi - lo) * ch, z = y(0);
  let g = '<line x1="0" x2="' + W + '" y1="' + z + '" y2="' + z + '" class="zero"/>';
  const pts = [];
  d.forEach((x, i) => {
    const cx = W - (i + 0.5) * cw, bw = Math.min(24, cw * 0.26);
    g += '<rect class="b-rev" x="' + (cx + 2) + '" y="' + y(x.in) + '" width="' + bw + '" height="' + Math.max(0, z - y(x.in)) + '" rx="3"><title>' + ymName(x.m) + ' · داخل ' + plain(x.in) + '</title></rect>';
    g += '<rect class="b-cost" x="' + (cx - bw - 2) + '" y="' + y(x.out) + '" width="' + bw + '" height="' + Math.max(0, z - y(x.out)) + '" rx="3"><title>' + ymName(x.m) + ' · خارج ' + plain(x.out) + '</title></rect>';
    g += '<text x="' + cx + '" y="' + (H - 9) + '" text-anchor="middle" class="ax' + (x.m === endYm ? ' cur' : '') + '">' + AR_MONTHS[+x.m.slice(5) - 1] + '</text>';
    pts.push([cx, y(x.bal), x]);
  });
  g += '<polyline class="l-net" points="' + pts.map(q => q[0] + ',' + q[1]).join(' ') + '"/>' + pts.map(q => '<circle class="p-net' + (q[2].bal < 0 ? ' neg' : '') + '" cx="' + q[0] + '" cy="' + q[1] + '" r="4"><title>' + ymName(q[2].m) + ' · الرصيد ' + plain(q[2].bal) + '</title></circle>').join('');
  return '<figure class="card ftrend"><figcaption><b>' + (n < 6 ? 'من بداية الدفاتر' : 'آخر ٦ شهور') + '</b><span class="lg"><i class="k-rev"></i>داخل</span><span class="lg"><i class="k-cost"></i>خارج</span><span class="lg"><i class="k-net"></i>الرصيد آخر الشهر</span></figcaption>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="الفلوس الداخلة والخارجة والرصيد بالشهر: ' + d.map(x => ymName(x.m) + ' رصيد ' + plain(x.bal)).join('، ') + '">' + g + '</svg></figure>';
}

/* Why profit and cash differ: the same period seen in the books and in the accounts. */
function profitVsCash(months, c) {
  const pl = finCalc(months);
  const set = new Set(c.months);
  const paidCogs = Object.entries(c.op.cats).filter(([k]) => (ECM[k] || ECM.misc).g === 'cogs').reduce((s, [, n]) => s - n, 0);
  const payPaid = -(c.op.payroll + c.op.advance), taxPaid = -c.op.tax;
  const otherPaid = Object.values(c.op.cats).reduce((s, n) => s - n, 0) - paidCogs - c.invNet;
  const late = (S.fin.accts || []).map(a => String(a.opening_date || '')).filter(d => d > c.from && d <= c.to).sort()[0];
  const rows = [
    ['المبيعات', pl.revenue, c.receipts + c.op.refund, 'المسجل مبيعات (بعد الخصم والمرتجع) مقابل اللي اتحصّل فعلًا. الفرق غالبًا COD لسه عند شركة الشحن أو أوردرات متعلّمش عليها مدفوعة.'],
    ['البضاعة', -pl.cogs, -paidCogs, 'تكلفة القطع اللي اتباعت مقابل اللي اتدفع في خامات وورشة وبضاعة. لو المدفوع أكبر، الفرق راكد في المخزن.'],
    ['المرتبات', -pl.payroll, -payPaid, 'المستحق عن الفترة مقابل المصروف فعلًا (مع السلف). مرتبات لسه متصرفتش بتبان هنا.'],
    ['المصروفات التانية', -(pl.courier + pl.opex - pl.payroll), -otherPaid, 'شحن العملاء كله محسوب مصروف لشركة الشحن في الدفاتر، والكاش بيبان لما تسجل الدفع. الشحن والتسويق والتشغيل والمعدات. الفرق بيظهر لو مصروف اتسجل بتاريخ قبل بداية رصيد حسابه.'],
    ['الضرائب', -pl.tax, -taxPaid, 'الضريبة التقديرية مقابل المدفوع فعلًا.'],
    ['إيرادات ومنصرفات تانية', 0, c.op.other_income + c.op.other_out, 'حركات كاش يدوي مش داخلة في قائمة الأرباح والخسائر.']
  ].filter(r => r[1] || r[2]);
  if (!set.size || !(pl.any || c.rows.length)) return '';
  return '<div class="card pad pvc"><div class="fh">' + ic('target') + ' <b>الربح مقابل الكاش</b></div>' +
    '<div class="tscroll"><table class="pl pvt"><thead><tr><th scope="col"></th><th scope="col" class="n">في الدفاتر</th><th scope="col" class="n">كاش فعلي</th><th scope="col" class="n">الفرق</th></tr></thead><tbody>' +
    rows.map(r => '<tr><th scope="row">' + r[0] + '<div class="muted small">' + r[3] + '</div></th><td class="n">' + finMoney(r[1], false) + '</td><td class="n">' + finMoney(r[2], false) + '</td><td class="n">' + finMoney(r[2] - r[1], false) + '</td></tr>').join('') +
    '<tr class="total"><th scope="row">صافي الربح ↔ صافي التشغيل والاستثمار</th><td class="n">' + finMoney(pl.net, false) + '</td><td class="n">' + finMoney(c.opNet + c.invNet, false) + '</td><td class="n">' + finMoney(c.opNet + c.invNet - pl.net, false) + '</td></tr>' +
    '</tbody></table></div>' + (late ? '<p class="muted small">أرصدة الحسابات بدأت ' + esc(fmtDay(late)) + '، فالكاش هنا من اليوم ده بس، والدفاتر للفترة كلها.</p>' : '') + '</div>';
}

function cashRows(c, p) {
  const R = [], line = (k, l, a, b) => R.push({ k, l, a, b });
  const chans = [...new Set(Object.keys(c.op.in).concat(Object.keys(p.op.in)))];
  line('sec', 'التدفق من التشغيل');
  chans.forEach(k => line('ind', 'تحصيل مبيعات · ' + (CHANNELS[k] || k), c.op.in[k] || 0, p.op.in[k] || 0));
  if (!chans.length) line('ind', 'تحصيل مبيعات', 0, 0);
  if (c.op.other_income || p.op.other_income) line('ind', 'إيرادات تانية', c.op.other_income, p.op.other_income);
  if (c.op.refund || p.op.refund) line('ind', 'فلوس رجعت لعملاء', c.op.refund, p.op.refund);
  Object.entries(FIN_GROUPS).forEach(([g, gn]) => {
    const cats = EXP_CATS.filter(x => x.g === g && !INVEST_CATS.has(x.k) && (c.op.cats[x.k] || p.op.cats[x.k]));
    if (!cats.length) return;
    line('grp', gn, cats.reduce((s, x) => s + (c.op.cats[x.k] || 0), 0), cats.reduce((s, x) => s + (p.op.cats[x.k] || 0), 0));
    cats.forEach(x => line('ind', x.n, c.op.cats[x.k] || 0, p.op.cats[x.k] || 0));
  });
  if (c.op.payroll || p.op.payroll) line('ind', 'مرتبات اتصرفت', c.op.payroll, p.op.payroll);
  if (c.op.advance || p.op.advance) line('ind', 'سلف موظفين', c.op.advance, p.op.advance);
  if (c.op.tax || p.op.tax) line('ind', 'ضرائب ورسوم', c.op.tax, p.op.tax);
  if (c.op.other_out || p.op.other_out) line('ind', 'منصرفات تانية', c.op.other_out, p.op.other_out);
  line('sub', 'صافي التدفق من التشغيل', c.opNet, p.opNet);
  line('sec', 'التدفق من الاستثمار');
  const inv = [...new Set(Object.keys(c.inv).concat(Object.keys(p.inv)))];
  inv.forEach(k => line('ind', (ECM[k] || ECM.misc).n, c.inv[k] || 0, p.inv[k] || 0));
  line('sub', 'صافي التدفق من الاستثمار', c.invNet, p.invNet);
  line('sec', 'التدفق من التمويل');
  ['owner_in', 'owner_out', 'loan_in', 'loan_repay'].forEach(k => { if (c.fin[k] || p.fin[k]) line('ind', CASH_K[k].n, c.fin[k], p.fin[k]); });
  line('sub', 'صافي التدفق من التمويل', c.finNet, p.finNet);
  if (c.adj || p.adj) line('line', 'تسويات جرد', c.adj, p.adj);
  line('total', 'صافي التغير في الفلوس', c.net, p.net);
  line('line', 'الرصيد أول الفترة', c.opening, p.opening);
  if (c.openings || p.openings) line('line', 'أرصدة افتتاحية لحسابات جديدة', c.openings, p.openings);
  line('grand', 'الرصيد آخر الفترة', c.closing, p.closing);
  return R;
}
function cashTable(c, p) {
  const R = cashRows(c, p), cls = { sec: 'sec', ind: 'ind', grp: 'grp', sub: 'sub', total: 'total', grand: 'grand', line: '' };
  return '<div class="card fin-pl"><div class="fh pad">' + ic('pl') + ' <b>قائمة التدفق النقدي</b>' +
    (c.check ? '<span class="pill badp" title="فيه حركة على حساب قبل تاريخ افتتاحه أو حساب اتحذف">فرق ' + plain(c.check) + ' — راجع الحسابات</span>' : '<span class="pill okp">' + ic('check', 12) + ' الأرصدة متطابقة</span>') +
    (c.transfers ? '<span class="muted small">تحويلات داخلية ' + plain(c.transfers) + ' (مش محسوبة)</span>' : '') + '</div>' +
    '<div class="tscroll"><table class="pl"><thead><tr><th scope="col">البند</th><th scope="col" class="n">' + esc(periodName(S.fin.ym, S.fin.period)) + '</th><th scope="col" class="n">الفترة اللي قبل</th></tr></thead><tbody>' +
    R.map(r => r.k === 'sec' ? '<tr class="sec"><th colspan="3">' + r.l + '</th></tr>' : '<tr class="' + cls[r.k] + '"><th scope="row">' + esc(r.l) + '</th><td class="n">' + finMoney(r.a, false) + '</td><td class="n">' + finMoney(r.b, false) + '</td></tr>').join('') +
    '</tbody></table></div></div>';
}

function rowTitle(r) {
  const k = CASH_K[r.kind] || { n: r.kind };
  if (r.kind === 'expense') return (ECM[r.category] || ECM.misc).n;
  if (r.kind === 'sale_receipt') return 'تحصيل ' + (r.counterparty || '') + (r.channel ? ' · ' + (CHANNELS[r.channel] || r.channel) : '');
  if (r.kind === 'refund' && r.source === 'shopify') return 'رد فلوس ' + (r.counterparty || '');
  if (r.kind === 'payroll') return 'مرتب ' + (r.counterparty || '');
  if (r.kind === 'transfer') { const o = S.fin.cash.find(x => x.transfer_id && x.transfer_id === r.transfer_id && x.id !== r.id); return (+r.amount < 0 ? 'تحويل إلى ' : 'تحويل من ') + (o ? accName(o.account_id) : '؟'); }
  return k.n;
}
/* Open Shopify orders since the books start whose money is not in yet (COD on the way or not shipped).
   Listed for tracking only, never counted. Paid-but-unshipped orders are excluded: their money is already in the ledger. */
const PEND_K = ['in_delivery', 'to_ship'];
function pendingOrders() {
  return PEND_K.map(k => pipeBucket(k).orders.map(o => Object.assign({ k }, o))).flat().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
}
function pendingRows(list, title) {
  if (!list.length) return '';
  return '<div class="exday pend"><div class="exdh"><span>' + title + '</span><span class="muted">' + finMoney(list.reduce((s, o) => s + (+o.amount || 0), 0), false) + ' متوقع · مش محسوب</span></div><div class="card">' +
    list.map(o => '<button class="exrow cfrow pendrow" data-pipe="' + o.k + '"><span class="cfi tr" aria-hidden="true">…</span><span class="grow"><b>' + esc(o.name) + ' · ' + esc(PIPE[o.k].n) + '</b><span class="muted small">' + esc([fmtDay(o.date), /cash on delivery/i.test(o.gateway || '') ? 'COD' : o.gateway || '', o.k === 'in_delivery' && o.shipped ? 'اتشحن ' + fmtDay(o.shipped) : ''].filter(Boolean).join(' · ')) + '</span></span><b class="amt">' + finMoney(+o.amount || 0, false) + '</b></button>').join('') +
    '</div></div>';
}
function cashLedger(c) {
  const f = S.fin, qq = f.cfQ.trim().toLowerCase(), isPend = f.cfDir === 'pending';
  const pendAll = pendingOrders(), pend = pendAll.filter(o => !qq || [o.name, o.gateway, PIPE[o.k].n].join(' ').toLowerCase().includes(qq));
  const list = isPend ? [] : c.rows.filter(r => (!f.cfAcc || r.account_id === f.cfAcc) &&
    (!f.cfDir || (f.cfDir === 'in' ? +r.amount > 0 && r.kind !== 'transfer' : f.cfDir === 'out' ? +r.amount < 0 && r.kind !== 'transfer' : f.cfDir === 'tr' ? r.kind === 'transfer' || r.kind === 'adjustment' : r.source === f.cfDir)) &&
    (!qq || [rowTitle(r), r.counterparty, r.note, accName(r.account_id)].join(' ').toLowerCase().includes(qq)))
    .sort((a, b) => a.txn_date === b.txn_date ? (a.created_at < b.created_at ? 1 : -1) : a.txn_date < b.txn_date ? 1 : -1);
  const lim = 150 * (f.cfMore + 1), shown = list.slice(0, lim);
  const days = {}; shown.forEach(r => (days[r.txn_date] = days[r.txn_date] || []).push(r));
  const tin = list.filter(r => r.kind !== 'transfer').reduce((s, r) => s + Math.max(0, +r.amount), 0), tout = list.filter(r => r.kind !== 'transfer').reduce((s, r) => s + Math.min(0, +r.amount), 0);
  return '<div class="card pad cfl" id="cfLedger"><div class="fh">' + ic('list') + ' <b>كل حركة الفلوس</b><span class="muted small">' + (isPend ? pend.length + ' أوردر مستني تحصيل · مش محسوب في الرصيد' : list.length + ' حركة · داخل ' + plain(tin) + ' · خارج ' + plain(-tout)) + '</span></div>' +
    '<div class="toolbar noprint"><input class="inp" id="cfQ" type="search" placeholder="ابحث برقم الأوردر، المورد، الموظف…" value="' + esc(f.cfQ) + '" aria-label="بحث في حركة الفلوس">' +
    '<select class="inp" id="cfFAcc" aria-label="الحساب"><option value="">كل الحسابات</option>' + accOptions(f.cfAcc) + '</select></div>' +
    '<div class="chips noprint">' + [['', 'الكل'], ['pending', 'لسه متحصلش' + (pendAll.length ? ' (' + pendAll.length + ')' : '')], ['in', 'داخل'], ['out', 'خارج'], ['tr', 'تحويلات وتسويات'], ['shopify', 'Shopify'], ['expense', 'مصروفات'], ['payroll', 'مرتبات'], ['manual', 'يدوي']].map(([k, n]) => '<button class="chip' + (f.cfDir === k ? ' on' : '') + '" data-cdir="' + k + '">' + n + '</button>').join('') + '</div>' +
    (isPend ? (pend.length ? pendingRows(pend, 'أوردرات لسه فلوسها متحصلتش') + '<p class="muted small">بتنزل في "داخل" لوحدها أول ما الأوردر يتعلّم مدفوع في Shopify.</p>' : '<div class="empty">مفيش أوردرات مستنية تحصيل' + (qq ? ' بالبحث ده' : '') + '.</div>') :
    (qq && pend.length ? pendingRows(pend, 'لسه متحصلش (مش محسوب)') : '') +
    (shown.length ? Object.keys(days).sort().reverse().map(d => '<div class="exday"><div class="exdh"><span>' + fmtDay(d) + '</span><span class="muted">' + finMoney(days[d].filter(r => r.kind !== 'transfer').reduce((s, r) => s + (+r.amount || 0), 0), false) + '</span></div><div class="card">' +
      days[d].map(r => { const a = +r.amount || 0; return '<button class="exrow cfrow" data-cash="' + r.id + '"><span class="cfi ' + (r.kind === 'transfer' || r.kind === 'adjustment' ? 'tr' : a > 0 ? 'in' : 'out') + '" aria-hidden="true">' + (r.kind === 'transfer' ? '⇄' : a > 0 ? '+' : '−') + '</span><span class="grow"><b>' + esc(rowTitle(r)) + '</b><span class="muted small">' + esc([accName(r.account_id), r.source !== 'manual' ? SRC_N[r.source] : '', r.kind === 'expense' ? r.counterparty : '', r.note].filter(Boolean).join(' · ')) + '</span></span><b class="amt' + (a < 0 ? ' neg' : ' pos') + '">' + (a > 0 ? '+' : '') + finMoney(a, false) + '</b></button>'; }).join('') +
      '</div></div>').join('') + (list.length > lim ? '<button class="btn sm ghost" id="cfMore" style="width:100%">اعرض ' + Math.min(150, list.length - lim) + ' كمان</button>' : '')
      : (qq && pend.length ? '' : '<div class="empty">' + (c.rows.length ? 'مفيش نتائج' : 'مفيش حركة فلوس في الفترة دي لسه. مبيعات Shopify والمصروفات والمرتبات بتنزل هنا لوحدها.') + '</div>'))) +
    '</div>';
}

/* ───────── ROWS & SHEETS ───────── */
function openCashRow(id) {
  const r = S.fin.cash.find(x => x.id === id); if (!r) return;
  if (r.source === 'expense') return openExpense(r.ref);
  if (r.source === 'payroll') return openSlip(r.ref);
  if (r.source === 'shopify') {
    sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">' + esc(rowTitle(r)) + '</b></div><div class="sb">' +
      '<dl class="facts"><dt>المبلغ</dt><dd>' + finMoney(r.amount) + '</dd><dt>التاريخ</dt><dd>' + esc(r.txn_date) + '</dd><dt>الحساب</dt><dd>' + esc(accName(r.account_id)) + '</dd><dt>طريقة الدفع في Shopify</dt><dd dir="auto">' + esc(r.note || '') + '</dd><dt>القناة</dt><dd>' + esc(CHANNELS[r.channel] || r.channel || '') + '</dd></dl>' +
      '<p class="muted small">الحركة دي متزامنة من Shopify ومش بتتعدل من هنا. لو الحساب غلط، غيّر ربط طريقة الدفع من "الحسابات" وكل الحركات القديمة هتتنقل.</p></div><div class="sf"><button class="btn" id="cMap">' + ic('wallet') + ' ربط طرق الدفع</button></div>');
    $('#x').onclick = closeSheet; $('#cMap').onclick = openAccounts;
    return;
  }
  if (r.kind === 'transfer') { const o = S.fin.cash.find(x => x.transfer_id === r.transfer_id && x.id !== r.id); const from = +r.amount < 0 ? r : o, to = +r.amount < 0 ? o : r; return openCashMove(r.id, { type: 'transfer', amount: Math.abs(+r.amount), account_id: from ? from.account_id : '', to: to ? to.account_id : '', txn_date: r.txn_date, note: r.note, legs: [r.id, o && o.id].filter(Boolean) }); }
  if (r.kind === 'adjustment') return openCashMove(r.id, { type: 'adjust', account_id: r.account_id, txn_date: r.txn_date, note: r.note, amount: +r.amount });
  openCashMove(r.id, { type: +r.amount > 0 ? 'in' : 'out', kind: r.kind, account_id: r.account_id, amount: Math.abs(+r.amount), txn_date: r.txn_date, channel: r.channel, counterparty: r.counterparty, note: r.note });
}

function openCashMove(id, pre) {
  pre = Object.assign({ type: 'in', txn_date: S.fin.ym === thisYm() ? today() : lastDay(S.fin.ym), account_id: 'cash' }, pre || {});
  let type = pre.type;
  const T = { in: 'داخل', out: 'خارج', transfer: 'تحويل', adjust: 'جرد / تسوية' };
  const draw = () => {
    const kinds = type === 'in' ? IN_KINDS : OUT_KINDS, kind = kinds.includes(pre.kind) ? pre.kind : kinds[0];
    const realAcc = a => !['manual'].includes(a.id);
    let body = '';
    if (type === 'in' || type === 'out') body =
      '<label class="lb" for="mKind">النوع</label><select class="inp" id="mKind">' + kinds.map(k => '<option value="' + k + '"' + (k === kind ? ' selected' : '') + '>' + CASH_K[k].n + '</option>').join('') + '</select>' +
      '<div id="mChWrap"' + (kind === 'sale_receipt' || kind === 'refund' ? '' : ' class="hidden"') + '><label class="lb" for="mCh">القناة</label><select class="inp" id="mCh">' + opts(CHANNELS, pre.channel || 'popup') + '</select><div class="muted small">مبيعات Shopify بتنزل لوحدها. سجّل هنا اللي اتباع برة Shopify بس.</div></div>' +
      '<label class="lb" for="mAmt">المبلغ (ج.م)</label><input class="inp num big" id="mAmt" inputmode="decimal" dir="ltr" autocomplete="off" value="' + (pre.amount ? esc(+pre.amount) : '') + '" placeholder="0">' +
      '<div class="g2"><div><label class="lb" for="mAcc">' + (type === 'in' ? 'دخلت في' : 'خرجت من') + '</label><select class="inp" id="mAcc">' + accOptions(pre.account_id) + '</select></div>' +
      '<div><label class="lb" for="mDate">التاريخ</label><input class="inp" type="date" id="mDate" value="' + esc(pre.txn_date) + '" max="' + today() + '" min="' + finStart() + '-01"></div></div>' +
      '<label class="lb" for="mWho">' + (type === 'in' ? 'من مين' : 'لمين') + '</label><input class="inp" id="mWho" dir="auto" maxlength="120" value="' + esc(pre.counterparty || '') + '" placeholder="مثلًا: البنك الأهلي، اسم الموظف، العميل">' +
      (type === 'out' && !id ? '<div class="alert info small">' + ic('alert') + ' مصروف تشغيل (خامات، إعلانات، شحن، إيجار…)؟ <button class="linkbtn" id="mExp">سجّله كمصروف</button> عشان يتحسب في الأرباح والخسائر كمان.</div>' : '');
    else if (type === 'transfer') body =
      '<label class="lb" for="mAmt">المبلغ اللي وصل (ج.م)</label><input class="inp num big" id="mAmt" inputmode="decimal" dir="ltr" autocomplete="off" value="' + (pre.amount ? esc(Math.round(+pre.amount * 100) / 100) : '') + '" placeholder="0">' +
      '<div class="g2"><div><label class="lb" for="mAcc">من</label><select class="inp" id="mAcc">' + accOptions(pre.account_id) + '</select></div><div><label class="lb" for="mTo">إلى</label><select class="inp" id="mTo">' + accOptions(pre.to || 'bank', realAcc) + '</select></div></div>' +
      '<label class="lb" for="mDate">التاريخ</label><input class="inp" type="date" id="mDate" value="' + esc(pre.txn_date) + '" max="' + today() + '" min="' + finStart() + '-01">' +
      (pre.legs ? '' : '<fieldset class="card pad chbox"><legend>خصم أو رسوم على التحويل</legend><div class="muted small">لو شركة الشحن أو Paymob أو البنك خصموا رسوم قبل ما يحوّلوا، اكتبها هنا. بتتسجل مصروف من الحساب المحوِّل.</div><div class="g2"><div><label class="lb" for="mFee">الرسوم (ج.م)</label>' + numInp('mFee', '') + '</div><div><label class="lb" for="mFeeCat">البند</label><select class="inp" id="mFeeCat">' + FEE_CATS.map(k => '<option value="' + k + '">' + ECM[k].n + '</option>').join('') + '</select></div></div></fieldset>');
    else body =
      '<p class="muted small">عدّيت الفلوس أو شفت رصيد البنك؟ اكتب الرصيد الفعلي، والفرق بيتسجل تسوية عشان الأرصدة تفضل مظبوطة.</p>' +
      '<div class="g2"><div><label class="lb" for="mAcc">الحساب</label><select class="inp" id="mAcc">' + accOptions(pre.account_id) + '</select></div><div><label class="lb" for="mDate">في يوم</label><input class="inp" type="date" id="mDate" value="' + esc(pre.txn_date) + '" max="' + today() + '" min="' + finStart() + '-01"></div></div>' +
      (id ? '<label class="lb" for="mAmt">مبلغ التسوية (+ زيادة، − عجز)</label><input class="inp num big" id="mAmt" dir="ltr" inputmode="text" value="' + esc(pre.amount) + '">'
        : '<label class="lb" for="mReal">الرصيد الفعلي (ج.م)</label><input class="inp num big" id="mReal" inputmode="decimal" dir="ltr" autocomplete="off" placeholder="0"><div class="muted small" id="mBook" aria-live="polite"></div>');
    sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">' + (id ? 'تعديل حركة' : 'حركة فلوس جديدة') + '</b></div><div class="sb">' +
      (id ? '' : '<div class="seg" role="radiogroup" aria-label="نوع الحركة" style="margin-bottom:6px">' + Object.entries(T).map(([k, n]) => '<button role="radio" aria-checked="' + (type === k) + '" class="' + (type === k ? 'on' : '') + '" data-mt="' + k + '">' + n + '</button>').join('') + '</div>') +
      body +
      '<label class="lb" for="mNote">ملاحظة</label><textarea class="inp" id="mNote" dir="auto" maxlength="500">' + esc(pre.note || '') + '</textarea>' +
      '<div class="alert bad hidden" id="mErr" role="alert"></div>' +
      '</div><div class="sf"><button class="btn pri" id="mSave">' + (id ? 'حفظ' : 'تسجيل') + '</button>' + (id ? '<button class="btn bad" id="mDel">' + ic('trash') + ' حذف</button>' : '<button class="btn ghost" id="mNo">إلغاء</button>') + '</div>');
    $('#x').onclick = closeSheet; const no = $('#mNo'); if (no) no.onclick = closeSheet;
    $$('[data-mt]').forEach(b => b.onclick = () => { keep(); type = b.dataset.mt; draw(); });
    const k = $('#mKind'); if (k) k.onchange = () => $('#mChWrap').classList.toggle('hidden', !['sale_receipt', 'refund'].includes(k.value));
    const ex = $('#mExp'); if (ex) ex.onclick = () => { keep(); openExpense(null, { amount: pre.amount, spent_on: pre.txn_date, account_id: pre.account_id }); };
    const real = $('#mReal'); if (real) { const upd = () => { const b = balanceAt($('#mAcc').value, $('#mDate').value || today()), d = Math.round((toNum(real.value) - b) * 100) / 100; $('#mBook').innerHTML = 'الرصيد في السيستم ' + finMoney(b, false) + (real.value.trim() ? ' · ' + (d ? (d > 0 ? 'زيادة ' : 'عجز ') + finMoney(Math.abs(d), false) : 'مظبوط') : ''); }; real.oninput = upd; $('#mAcc').onchange = upd; $('#mDate').onchange = upd; upd(); }
    $('#mSave').onclick = save;
    const del = $('#mDel'); if (del) del.onclick = async () => { if (!confirm('حذف الحركة دي' + (pre.legs ? ' (الطرفين)' : '') + '؟')) return; if (await finSave(sb.from('hq_fin_cash').delete().in('id', pre.legs || [id]).eq('source', 'manual'), 'اتحذفت')) closeSheet(); };
    const amt = $('#mAmt') || $('#mReal'); setTimeout(() => amt && amt.focus(), 80);
  };
  const keep = () => { const g = s => { const e = $(s); return e ? e.value : undefined; }; if (g('#mAmt') !== undefined) pre.amount = toNum(g('#mAmt')); if (g('#mAcc')) pre.account_id = g('#mAcc'); if (g('#mDate')) pre.txn_date = g('#mDate'); if (g('#mKind')) pre.kind = g('#mKind'); if (g('#mNote') !== undefined) pre.note = g('#mNote'); if (g('#mWho') !== undefined) pre.counterparty = g('#mWho'); if (g('#mTo')) pre.to = g('#mTo'); };
  const err = t => { $('#mErr').textContent = t; $('#mErr').classList.remove('hidden'); };
  const save = async () => {
    const acc = $('#mAcc').value, date = $('#mDate').value || today(), note = $('#mNote').value.trim() || null, now = new Date().toISOString();
    if (!acc) return err('اختار الحساب');
    if (date < finStart() + '-01') return err('التاريخ قبل بداية الدفاتر');
    const early = [acc, type === 'transfer' ? $('#mTo').value : ''].map(accOf).find(a => a && date < String(a.opening_date || ''));
    if (early) return err('رصيد «' + early.name + '» بادئ من ' + early.opening_date + '، والحركة قبل كده مش هتتحسب. غيّر التاريخ، أو تاريخ بداية الحساب من «الحسابات والأرصدة».');
    const btn = $('#mSave'); btn.disabled = true;
    let ok = false;
    if (type === 'transfer') {
      const amount = Math.round(toNum($('#mAmt').value) * 100) / 100, to = $('#mTo').value, fee = $('#mFee') ? Math.round(toNum($('#mFee').value) * 100) / 100 : 0;
      if (!(amount > 0)) { btn.disabled = false; return err('اكتب المبلغ'); }
      if (acc === to) { btn.disabled = false; return err('اختار حسابين مختلفين'); }
      if (pre.legs) {
        const legs = S.fin.cash.filter(x => pre.legs.includes(x.id)), out = legs.find(x => +x.amount < 0), inn = legs.find(x => +x.amount > 0);
        const res = await Promise.all([out && sb.from('hq_fin_cash').update({ account_id: acc, amount: -amount, txn_date: date, note, updated_at: now }).eq('id', out.id), inn && sb.from('hq_fin_cash').update({ account_id: to, amount, txn_date: date, note, updated_at: now }).eq('id', inn.id)].filter(Boolean));
        ok = !res.some(x => x.error); if (!ok) console.error(res);
      } else {
        const tid = crypto.randomUUID(), base = { txn_date: date, kind: 'transfer', source: 'manual', transfer_id: tid, note, created_by: S.me.id };
        const { error } = await sb.from('hq_fin_cash').insert([Object.assign({ account_id: acc, amount: -amount }, base), Object.assign({ account_id: to, amount }, base)]);
        ok = !error; if (error) console.error(error);
        if (ok && fee > 0) {
          const a = accOf(acc), { error: fe } = await sb.from('hq_fin_expenses').insert({ spent_on: date, category: $('#mFeeCat').value, amount: fee, method: ACC_METHOD[a && a.type] || 'bank', account_id: acc, vendor: a ? a.name : null, note: 'خصم عند التحويل لـ ' + accName(to), created_by: S.me.id });
          if (fe) { console.error(fe); toast('التحويل اتسجل بس الرسوم لأ — سجّلها كمصروف', 3500); }
        }
      }
    } else if (type === 'adjust') {
      let amount;
      if (id) amount = Math.round(toNum($('#mAmt').value) * 100) / 100;
      else { if (!$('#mReal').value.trim()) { btn.disabled = false; return err('اكتب الرصيد الفعلي'); } amount = Math.round((toNum($('#mReal').value) - balanceAt(acc, date)) * 100) / 100; }
      if (!amount) { btn.disabled = false; closeSheet(); return toast('الرصيد مظبوط، مفيش تسوية', 1500); }
      const rec = { txn_date: date, account_id: acc, amount, kind: 'adjustment', source: 'manual', note: note || (amount > 0 ? 'زيادة في الجرد' : 'عجز في الجرد'), updated_at: now };
      const { error } = id ? await sb.from('hq_fin_cash').update(rec).eq('id', id) : await sb.from('hq_fin_cash').insert(Object.assign(rec, { created_by: S.me.id }));
      ok = !error; if (error) console.error(error);
    } else {
      const amount = Math.round(toNum($('#mAmt').value) * 100) / 100, kind = $('#mKind').value;
      if (!(amount > 0)) { btn.disabled = false; return err('اكتب المبلغ'); }
      const rec = { txn_date: date, account_id: acc, amount: CASH_K[kind].d * amount, kind, channel: ['sale_receipt', 'refund'].includes(kind) ? $('#mCh').value : null, counterparty: $('#mWho').value.trim() || null, note, source: 'manual', updated_at: now };
      const { error } = id ? await sb.from('hq_fin_cash').update(rec).eq('id', id) : await sb.from('hq_fin_cash').insert(Object.assign(rec, { created_by: S.me.id }));
      ok = !error; if (error) console.error(error);
    }
    if (!ok) { btn.disabled = false; return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
    closeSheet(); await loadFin(true); renderAll(); toast(id ? 'تم الحفظ' : 'اتسجلت الحركة', 1200);
  };
  draw();
}

/* Accounts, opening balances and which account each Shopify payment method lands in. */
function openAccounts() {
  const f = S.fin, accts = (f.accts || []).slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)), map = Object.assign({}, f.cfg.gateway_map || {});
  const gws = [...new Set((f.cfg.gateways || []).concat(Object.keys(map)))].sort();
  const used = new Set(f.cash.map(r => r.account_id));
  const row = (a, i) => '<fieldset class="card pad chbox accrow" data-ai="' + i + '"><legend>' + esc(a.name || 'حساب جديد') + '</legend>' +
    '<div class="g2"><div><label class="lb" for="an' + i + '">الاسم</label><input class="inp" id="an' + i + '" maxlength="80" value="' + esc(a.name || '') + '"></div>' +
    '<div><label class="lb" for="aty' + i + '">النوع</label><select class="inp" id="aty' + i + '">' + opts(ACC_T, a.type || 'cash') + '</select></div>' +
    '<div><label class="lb" for="ab' + i + '">الرصيد الافتتاحي</label>' + numInp('ab' + i, a.opening_balance ? +a.opening_balance : '') + '</div>' +
    '<div><label class="lb" for="ad' + i + '">في يوم</label><input class="inp" type="date" id="ad' + i + '" value="' + esc(a.opening_date || finStart() + '-01') + '"></div></div>' +
    '<label class="boolrow"><input type="checkbox" id="aa' + i + '"' + (a.active !== false ? ' checked' : '') + '><span><b>شغّال</b><span class="muted small">' + (used.has(a.id) ? 'عليه حركة، فمش بيتحذف؛ وقّفه بس.' : 'وقّفه لو مش بتستخدمه.') + '</span></span></label></fieldset>';
  const rows = accts.map(a => Object.assign({}, a));
  sheet('<div class="sh"><button class="btn ghost sm" id="x" aria-label="إغلاق">' + ic('x') + '</button><b class="grow">الحسابات والأرصدة</b></div><div class="sb">' +
    '<p class="muted small">الرصيد الافتتاحي = اللي كان موجود فعلًا في الحساب أول يوم في الدفاتر (' + esc(ymName(finStart())) + '). اعمل جرد لكل حساب وسجّله هنا مرة واحدة.</p>' +
    '<div class="alert info small">' + ic('alert') + ' معندكش فلوس دلوقتي؟ <button class="linkbtn" id="accZero">ابدأ كل الحسابات من صفر النهارده</button></div>' +
    '<div id="accRows">' + rows.map(row).join('') + '</div><button class="btn sm" id="accAdd">' + ic('plus') + ' حساب جديد</button>' +
    '<div class="sectitle">طرق الدفع في Shopify</div><div class="muted small">كل تحصيل من Shopify بينزل في الحساب اللي تختاره لطريقة الدفع بتاعته. لو غيّرت، كل الحركات اللي فاتت بتتنقل.</div>' +
    (gws.length ? gws.map((g, i) => '<div class="g2 gwrow"><div class="gwn" dir="auto" id="gwl' + i + '">' + esc(g) + '</div><div><select class="inp" id="gw' + i + '" aria-labelledby="gwl' + i + '">' + accOptions(map[g] || DEFAULT_GW(g)) + '</select></div></div>').join('') : '<div class="muted small">لسه مفيش مدفوعات متزامنة.</div>') +
    '</div><div class="sf"><button class="btn pri" id="accSave">حفظ</button><button class="btn ghost" id="accNo">إلغاء</button></div>');
  $('#x').onclick = closeSheet; $('#accNo').onclick = closeSheet;
  $('#accZero').onclick = startFromZero;
  $('#accAdd').onclick = () => { const i = rows.length; rows.push({ type: 'cash', active: true, opening_date: finStart() + '-01', _new: true }); $('#accRows').insertAdjacentHTML('beforeend', row(rows[i], i)); $('#an' + i).focus(); };
  $('#accSave').onclick = async () => {
    const up = [];
    for (let i = 0; i < rows.length; i++) {
      const name = $('#an' + i).value.trim();
      if (!name) { if (rows[i]._new) continue; $('#an' + i).focus(); return toast('اكتب اسم الحساب', 2000); }
      const rec = { name, type: $('#aty' + i).value, opening_balance: Math.round(toNum($('#ab' + i).value) * 100) / 100, opening_date: $('#ad' + i).value || finStart() + '-01', active: $('#aa' + i).checked, sort: i + 1 };
      if (!rows[i]._new) rec.id = rows[i].id;
      up.push(rec);
    }
    const nmap = {}; gws.forEach((g, i) => { const v = $('#gw' + i).value; if (v && v !== DEFAULT_GW(g)) nmap[g] = v; });
    const mapChanged = JSON.stringify(Object.entries(nmap).sort()) !== JSON.stringify(Object.entries(f.cfg.gateway_map || {}).sort());
    $('#accSave').disabled = true;
    const olds = up.filter(r => r.id), news = up.filter(r => !r.id);
    const res = await Promise.all([olds.length && sb.from('hq_fin_accounts').upsert(olds), news.length && sb.from('hq_fin_accounts').insert(news), mapChanged && sb.from('hq_fin_settings').update({ gateway_map: nmap, updated_by: S.me.id, updated_at: new Date().toISOString() }).eq('id', 1)].filter(Boolean));
    if (res.some(x => x.error)) { console.error(res); $('#accSave').disabled = false; return toast('لم يتم الحفظ — حاول مرة أخرى', 3000); }
    closeSheet(); await loadFin(true); renderAll(); toast('تم الحفظ', 1200);
    if (mapChanged) { toast('بننقل مدفوعات Shopify للحسابات الجديدة…', 2500); await sb.functions.invoke('shopify-sales', { body: { cash: 'all' } }).catch(e => console.warn(e)); await loadFin(true); renderAll(); toast('اتنقلت المدفوعات', 1500); }
  };
}

FIN_ROUTES.push('cashflow');
VIEWS.cashflow = viewCashflow;
