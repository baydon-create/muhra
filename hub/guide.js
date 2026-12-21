'use strict';
/* Guidance: tells each member what to do next.
   focusQueue()  → Home: everything waiting on me, most urgent first. The first one is the big card, the next three are the plan.
   guideFor(r)   → the coloured banner on every other page: what needs doing here, with one button that goes to it.
   Both only read data that is already loaded. Nothing here changes a record; the buttons open the right place. */

const cntAr = (c, one, two, few, many) => c === 1 ? one : c === 2 ? two : c + ' ' + (c >= 3 && c <= 10 ? few : many);   // Arabic counting
const daysAr = n => cntAr(n, 'يوم', 'يومين', 'أيام', 'يوم');
const myItem = i => i.owner === S.me.id || (i.helpers || []).includes(S.me.id);
const lateDays = i => Math.max(...[i.due_date, i.publish_date].filter(Boolean).map(d => -dayDiff(d)), 0);
const byDate = (a, b) => (a.due_date || a.publish_date || '9999').localeCompare(b.due_date || b.publish_date || '9999');
function firstGap(days = 7) { for (let d = 0; d < days; d++) { const k = addDays(today(), d); if (!S.items.some(i => i.publish_date === k)) return k; } return null; }
const whenAr = k => { const d = dayDiff(k); return d === 0 ? 'النهارده' : d === 1 ? 'بكرة' : 'يوم ' + fmtDay(k); };

function focusQueue() {
  const me = S.me.id, q = [], seen = new Set();
  const add = (id, o) => { if (seen.has(id)) return; seen.add(id); q.push(o); };
  const item = (i, w, ic0, why, btn) => add(i.id, { w, ic: ic0, why, t: i.title, img: itemImg(i), ph: TYPE_IC[i.type] || 'file', btn, run: () => openItem(i.id) });
  const task = (t, w, ic0, why, btn) => add(t.id, { w, ic: ic0, why, t: t.title, img: '', ph: 'tasks', btn, run: () => openTask(t.id) });
  const mine = S.items.filter(i => myItem(i) && !['review', ...DONE_STAGES].includes(i.stage)).sort(byDate);
  const tasks = S.tasks.filter(t => assigneesOf(t).includes(me) && t.status !== 'Done').sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
  const late = d => d > 0 ? 'متأخر ' + daysAr(d) : 'الموعد فات';
  mine.filter(isLate).forEach(i => item(i, 'bad', 'alert', late(lateDays(i)), 'كمّل الشغل عليه'));
  tasks.filter(isOD).forEach(t => task(t, 'bad', 'alert', late(-dayDiff(t.deadline)), 'افتح المهمة'));
  mine.filter(i => i.changes_note).forEach(i => item(i, 'warn', 'edit', 'مطلوب منك تعديل', 'شوف التعديل'));
  if (isApprover()) S.items.filter(i => i.stage === 'review').sort(byDate).forEach(i => item(i, 'warn', 'crown', 'مستني موافقتك', 'راجعه ووافق'));
  mine.filter(i => i.due_date && dayDiff(i.due_date) === 0).forEach(i => item(i, 'warn', 'clock', 'آخر ميعاد النهارده', 'كمّل الشغل عليه'));
  tasks.filter(t => t.deadline && dayDiff(t.deadline) === 0).forEach(t => task(t, 'warn', 'clock', 'آخر ميعاد النهارده', 'افتح المهمة'));
  tasks.filter(t => t.priority === 'Urgent').forEach(t => task(t, 'bad', 'zap', 'مهمة عاجلة', 'افتح المهمة'));
  S.tasks.filter(t => t.status === 'Done' && assigneesOf(t).includes(me) && !(t.signed_by || []).includes(me)).forEach(t => task(t, 'info', 'pen', 'محتاجة توقيعك', 'وقّع عليها'));
  mine.filter(i => i.publish_date && dayDiff(i.publish_date) <= 2).forEach(i => item(i, 'warn', 'cal', 'نشره ' + whenAr(i.publish_date), 'جهّزه للنشر'));
  mine.forEach(i => item(i, 'info', 'board', i.due_date ? 'ميعاده ' + whenAr(i.due_date) : 'عليك في خط الإنتاج', 'كمّل الشغل عليه'));
  tasks.forEach(t => task(t, 'info', 'tasks', t.deadline ? 'ميعادها ' + whenAr(t.deadline) : 'مهمة مفتوحة عليك', 'افتح المهمة'));
  const gap = firstGap();
  if (gap) add('gap', { w: 'info', ic: 'cal', why: 'يوم فاضي في الجدول', t: 'مفيش محتوى ' + whenAr(gap), img: '', ph: 'cal', btn: 'ضيف محتوى لليوم ده', run: () => newItem({ publish_date: gap }) });
  return q;
}
function homeFocus(q) {
  const a = q[0];
  const now = a
    ? '<div class="now"><span class="im"' + (a.img ? ' style="background-image:url(\'' + esc(a.img) + '\')"' : '') + '>' + (a.img ? '' : icon(a.ph, 30)) + '</span><div class="nb"><span class="k">' + ic('target', 15) + 'ابدأ بدي دلوقتي</span>' +
      '<span class="t" dir="auto">' + esc(a.t) + '</span><span class="why w-' + a.w + '">' + ic(a.ic) + a.why + '</span><button class="btn cta lgx" data-focus="0">' + a.btn + ic('chevL', 17) + '</button></div></div>'
    : '<div class="now"><span class="im">' + icon('check', 34) + '</span><div class="nb"><span class="k" style="color:var(--ok)">خلصت اللي عليك</span><span class="t">مفيش حاجة مستنياك، والأسبوع كله متغطي</span><button class="btn cta lgx" data-focus="new">ابدأ فكرة جديدة' + ic('chevL', 17) + '</button></div></div>';
  const rest = q.slice(1, 4);
  return { now, plan: rest.length ? '<ol class="plan" aria-label="بعد كده">' + rest.map((x, i) => '<li><button data-focus="' + (i + 1) + '"><span class="no">' + (i + 2) + '</span><span class="grow"><b dir="auto">' + esc(x.t) + '</b><small>' + x.why + '</small></span>' + ic('chevL', 17) + '</button></li>').join('') + '</ol>' : '' };
}
function bindFocus(v, q) { $$('[data-focus]', v).forEach(b => b.onclick = () => b.dataset.focus === 'new' ? newItem() : q[+b.dataset.focus].run()); }

/* ───────── THE PAGE BANNER ───────── */
const scrollTo_ = sel => () => { const el = $(sel); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
const GUIDES = {
  content(pool = S.items) {
    const open = pool.filter(i => !DONE_STAGES.includes(i.stage)), rev = open.filter(i => i.stage === 'review').sort(byDate);
    if (isApprover() && rev.length) return { ic: 'crown', t: cntAr(rev.length, 'كارت واحد مستني', 'كارتين مستنيين', 'كروت مستنية', 'كارت مستني') + ' موافقتك', s: 'ابدأ بـ«' + rev[0].title + '»' + (rev[0].publish_date ? '، نشره ' + whenAr(rev[0].publish_date) : '') + '.', btn: 'راجع ووافق', run: () => openItem(rev[0].id) };
    const late = open.filter(isLate).sort((a, b) => myItem(b) - myItem(a) || lateDays(b) - lateDays(a));
    if (late.length) return { ic: 'alert', t: cntAr(late.length, 'كارت واحد متأخر', 'كارتين متأخرين', 'كروت متأخرة', 'كارت متأخر'), s: 'الأولوية لـ«' + late[0].title + '»' + (late[0].owner ? ' مع ' + firstName(late[0].owner) : '') + '.', btn: 'افتح المتأخر', run: () => openItem(late[0].id) };
    const next = open.filter(myItem).sort(byDate)[0];
    if (next) return { ic: 'target', t: 'اللي عليك دلوقتي: ' + next.title, s: 'خلّص الخطوة اللي هو فيها كلها، وبعدها بينقل للي بعدها.', btn: 'كمّل الشغل', run: () => openItem(next.id) };
    return { ic: 'bulb', t: 'كل حاجة ماشية في ميعادها', s: 'وقت كويس تضيف فكرة جديدة للأسبوع الجاي.', btn: 'فكرة جديدة', run: () => fabAction() };
  },
  studio() { return GUIDES.content(S.items.filter(i => i.private)); },
  calendar() {
    const k = firstGap();
    if (k) return { ic: 'cal', t: whenAr(k) + ' لسه من غير محتوى', s: 'الأيام الصفرا في التقويم فاضية. املاها الأول عشان النشر ميقفش.', btn: 'ضيف محتوى', run: () => newItem({ publish_date: k }) };
    return { ic: 'check', t: 'الأسبوع كله متغطي', s: 'مفيش يوم فاضي في السبع أيام الجايين. راجع إن كل محتوى جاهز قبل ميعاده.' };
  },
  tasks() {
    const mine = S.tasks.filter(t => assigneesOf(t).includes(S.me.id) && t.status !== 'Done').sort((a, b) => String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
    const od = S.tasks.filter(isOD).sort((a, b) => assigneesOf(b).includes(S.me.id) - assigneesOf(a).includes(S.me.id) || String(a.deadline).localeCompare(String(b.deadline)));
    if (od.length) return { ic: 'alert', t: cntAr(od.length, 'مهمة واحدة متأخرة', 'مهمتين متأخرين', 'مهام متأخرة', 'مهمة متأخرة'), s: 'ابدأ بـ«' + od[0].title + '»، ميعادها كان ' + fmtShort(od[0].deadline) + '.', btn: 'افتح المهمة', run: () => openTask(od[0].id) };
    const n = mine.find(t => t.priority === 'Urgent') || mine[0];
    if (n) return { ic: n.priority === 'Urgent' ? 'zap' : 'target', t: 'مهمتك الجاية: ' + n.title, s: n.deadline ? 'ميعادها ' + whenAr(n.deadline) + '.' : 'من غير ميعاد محدد.', btn: 'افتح المهمة', run: () => openTask(n.id) };
    return { ic: 'check', t: 'مفيش مهام مفتوحة عليك', s: isAdmin() ? 'تقدر توزع مهمة جديدة على الفريق.' : 'هيوصلك إشعار أول ما تتضافلك مهمة.', btn: isAdmin() ? 'مهمة جديدة' : '', run: () => newTask() };
  },
  briefs() {
    const me = S.me.id, open = S.briefs.filter(b => !b.task_id && !b.content_id && dayDiff(String(b.created_at).slice(0, 10)) >= -14 && (!b.assignees || !b.assignees.length || b.assignees.includes(me) || isAdmin()))
      .sort((a, b) => URG.indexOf(a.urgency) - URG.indexOf(b.urgency));
    if (open.length) return { ic: 'crown', t: cntAr(open.length, 'بريف واحد لسه متحولش', 'بريفين لسه متحولوش', 'بريفات لسه متحولتش', 'بريف لسه متحولش') + ' لشغل', s: 'أولهم أولويته «' + (URG_AR[open[0].urgency] || 'عادي') + '». حوّله لمحتوى أو مهمة عشان يبقى له مسؤول وميعاد.', btn: 'وريني البريف', run: () => { const el = document.getElementById('brief-' + open[0].id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); } } };
    return { ic: 'check', t: 'كل البريفات اتحولت لشغل', s: 'أي بريف جديد هيظهر هنا وهيوصلك إشعار.' };
  },
  products() {
    if (!S.products.length || S.prodFilter.stock === 'none') return { ic: 'bag', t: 'اختار قطعة واعملها محتوى', s: 'دوس على أي منتج عشان تشوف صوره والمحتوى والمهام المربوطة بيه.' };
    const n = S.products.filter(p => p.status === 'ACTIVE' && !(p.inventory != null && p.inventory <= 0) && !contentFor(p.id).length).length;
    if (n) return { ic: 'bag', t: cntAr(n, 'منتج واحد متاح للبيع', 'منتجين متاحين للبيع', 'منتجات متاحة للبيع', 'منتج متاح للبيع') + ' من غير أي محتوى', s: 'دي قطع موجودة في المخزون ومحدش بيعرضها. اختار منها فكرتك الجاية.', btn: 'وريني المنتجات', run: () => { Object.assign(S.prodFilter, { q: '', col: '', status: 'ACTIVE', stock: 'none' }); renderAll(); } };
    return { ic: 'check', t: 'كل المنتجات المتاحة ليها محتوى', s: 'دوس على أي منتج عشان تشوف المحتوى المربوط بيه.' };
  },
  ads() {
    if (!S.ads) return null;
    const n = S.ads.filter(a => a.status === 'new').length;
    if (n && S.adsFilter.status !== 'new') return { ic: 'ads', t: cntAr(n, 'إعلان واحد جديد', 'إعلانين جداد', 'إعلانات جديدة', 'إعلان جديد') + ' للمراجعة', s: 'اللي ينفع حوّله لمحتوى، والباقي أرشفه عشان القايمة تفضل نضيفة.', btn: 'راجع الجديد', run: () => { S.adsFilter.status = 'new'; renderAll(); } };
    return { ic: 'ads', t: 'حوّل الإعلان الناجح لفكرة', s: 'افتح أي إعلان واستخدمه كمرجع لمحتوى جديد في خط الإنتاج.' };
  },
  ideas() { return { ic: 'bulb', t: 'خد فكرة شغالة وابنيها لمهرة', s: 'البوستات مترتبة بنسبة التفاعل. احفظ اللي يعجبك، أو الصق رابط من عندك.', btn: 'الصق رابط', run: () => { const el = $('#refLink'); if (el) el.focus(); } }; },
  publish() {
    if (!S.publish) return null;
    let k = null; for (let d = 0; d < 4 && !k; d++) { const x = addDays(today(), d); if (!S.publish.some(p => p.post_date === x)) k = x; }
    const root = S.publishMeta && S.publishMeta.root_folder_id;
    if (k) return { ic: 'folder', t: 'مفيش منتجات للنشر ' + whenAr(k), s: 'ضيف فولدر اليوم وجواه فولدر المنتج في Google Drive، والبوت هينشره في ميعاده.', btn: root ? 'افتح Google Drive' : '', run: () => window.open(driveFolder(root), '_blank', 'noopener') };
    return { ic: 'check', t: 'النشر متغطي لحد ' + fmtDay(addDays(today(), 3)), s: 'البوت شغال لوحده. راجع بس إن أعداد الصور والريلز مظبوطة.' };
  },
  stats() {
    const l = S.items.filter(isLate);
    if (l.length) { const by = {}; l.forEach(i => { if (i.owner) by[i.owner] = (by[i.owner] || 0) + 1; }); const top = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
      return { ic: 'alert', t: cntAr(l.length, 'كارت واحد متأخر', 'كارتين متأخرين', 'كروت متأخرة', 'كارت متأخر') + ' في الفريق', s: top ? 'أكتر حد محتاج مساعدة: ' + firstName(top[0]) + ' (' + top[1] + ').' : '', btn: 'روح لخط الإنتاج', run: () => go('content') }; }
    return { ic: 'check', t: 'الفريق ماشي في ميعاده', s: 'مفيش أي محتوى متأخر دلوقتي.' };
  },
  team() {
    if (S.tg && !tgLinked()) return { ic: 'bell', t: 'فعّل الإشعارات الأول', s: 'من غيرها مش هتعرف بالمهام والموافقات والتعديلات في وقتها.', btn: 'ربط الإشعارات', run: scrollTo_('.pushcard') };
    return null;
  },
  finance() {
    const f = S.fin; if (!f.loaded || f.missing || f.error) return null;
    if (f.cfg.shopify_error) return { ic: 'alert', t: 'مزامنة Shopify واقفة', s: 'المبيعات اللي قدامك ممكن تكون قديمة. زامن تاني، ولو فضلت واقفة كلم المسؤول عن الربط.', btn: 'زامن دلوقتي', run: () => syncShopify() };
    const cur = periodMonths(f.ym, f.period), c = finCalc(cur);
    if (c.cogsMissing) return { ic: 'tag', t: cntAr(c.cogsMissing, 'قطعة واحدة اتباعت', 'قطعتين اتباعوا', 'قطع اتباعت', 'قطعة اتباعت') + ' من غير تكلفة', s: 'صافي الربح باين أعلى من الحقيقة لحد ما تكتب تكلفتها في Shopify.', btn: 'شوف القطع', run: scrollTo_('.fin-miss') };
    if (!f.exp.some(e => ymOf(e.spent_on) === f.ym)) return { ic: 'wallet', t: 'مفيش مصروفات متسجلة لشهر ' + AR_MONTHS[+f.ym.slice(5) - 1], s: 'الربح مش هيبقى حقيقي غير لما تسجل المصروفات.', btn: 'سجّل مصروف', run: () => openExpense() };
    if (!c.revenue) return null;
    return c.net >= 0 ? { ic: 'pl', t: 'الفترة دي كسبانة، وهامش الربح ' + fmtPct(c.net / c.revenue * 100), s: 'ابدأ بـ«صحة البيزنس» عشان تعرف أنهي رقم محتاج يتحسن.' }
      : { ic: 'alert', t: 'الفترة دي خسرانة', s: 'ابدأ بـ«صحة البيزنس»: النقط الحمرا هي اللي بتاكل الربح.' };
  },
  cashflow() {
    const f = S.fin; if (!f.loaded || f.missing || f.cashMissing || f.error || !f.cfg.cash_pipeline) return null;
    const p = pipeBucket('paid_unshipped'), s = pipeBucket('to_ship'), d = pipeBucket('in_delivery');
    const o = n => cntAr(n, 'أوردر واحد', 'أوردرين', 'أوردرات', 'أوردر');
    if (p.n) return { ic: 'bag', t: cntAr(p.n, 'أوردر واحد مدفوع ولسه متشحنش', 'أوردرين مدفوعين ولسه متشحنوش', 'أوردرات مدفوعة ولسه متشحنتش', 'أوردر مدفوع ولسه متشحنش'), s: 'العميل دفع ومستني. دول أول حاجة تتجهز.', btn: 'شوف الأوردرات', run: () => openPipe('paid_unshipped') };
    if (s.n) return { ic: 'bag', t: cntAr(s.n, 'أوردر واحد لسه متشحنش', 'أوردرين لسه متشحنوش', 'أوردرات لسه متشحنتش', 'أوردر لسه متشحنش'), s: 'فلوسهم مش هتدخل غير بعد الشحن والتحصيل.', btn: 'شوف الأوردرات', run: () => openPipe('to_ship') };
    if (d.n) return { ic: 'cash', t: o(d.n) + ' مع شركة الشحن', s: 'تابع التحصيل، وعلّم الأوردر مدفوع في Shopify أول ما فلوسه توصل.', btn: 'شوف الأوردرات', run: () => openPipe('in_delivery') };
    return { ic: 'check', t: 'مفيش فلوس معلقة', s: 'كل الأوردرات اتشحنت واتحصّلت.' };
  },
  expenses() {
    const f = S.fin; if (!f.loaded || f.missing || f.error) return null;
    const list = f.exp.filter(e => ymOf(e.spent_on) === f.ym), b = f.cfg.budgets || {}, by = {};
    list.forEach(e => by[e.category] = (by[e.category] || 0) + (+e.amount || 0));
    const over = Object.keys(by).filter(k => +b[k] && by[k] > +b[k]).sort((x, y) => (by[y] - b[y]) - (by[x] - b[x]));
    if (over.length) return { ic: 'alert', t: cntAr(over.length, 'بند واحد عدّى', 'بندين عدّوا', 'بنود عدّت', 'بند عدّى') + ' الميزانية', s: 'أكبرهم «' + (ECM[over[0]] || ECM.misc).n + '». راجعه قبل ما تصرف عليه تاني.', btn: 'شوف الميزانية', run: scrollTo_('.fin-bud') };
    if (!list.length) return { ic: 'wallet', t: 'لسه مفيش مصروفات لشهر ' + AR_MONTHS[+f.ym.slice(5) - 1], s: 'سجل أول بأول، عشان الربح والتدفق النقدي يطلعوا صح.', btn: 'سجّل مصروف', run: () => openExpense() };
    return { ic: 'check', t: 'المصروفات في حدود الميزانية', s: 'سجل أي مصروف جديد أول ما يحصل من «إضافة سريعة».' };
  },
  payroll() {
    const f = S.fin; if (!f.loaded || f.missing || f.error) return null;
    const rows = f.pay.filter(p => ymOf(p.period) === f.ym), mo = AR_MONTHS[+f.ym.slice(5) - 1];
    if (!f.emps.length) return { ic: 'payroll', t: 'ضيف أول موظف', s: 'سجل نظام المرتب مرة واحدة، وبعدها المرتبات بتتجهز كل شهر بضغطة.', btn: 'موظف جديد', run: () => openEmployee() };
    if ($('#pyGen')) return { ic: 'payroll', t: 'مرتبات ' + mo + ' لسه متجهزتش كلها', s: 'جهّزها الأول، وراجع البونص والخصومات قبل الصرف.', btn: 'جهّز المرتبات', run: () => { const b = $('#pyGen'); if (b) b.click(); } };
    const un = rows.filter(r => r.status !== 'paid').length;
    if (un) return { ic: 'payroll', t: cntAr(un, 'مرتب واحد لسه', 'مرتبين لسه', 'مرتبات لسه', 'مرتب لسه') + ' متصرفش', s: 'راجع صافي كل موظف، وبعدين سجّل الصرف.', btn: 'راجع المرتبات', run: scrollTo_('.paylist') };
    return rows.length ? { ic: 'check', t: 'مرتبات ' + mo + ' اتصرفت كلها', s: 'تقدر تطبع قسيمة أي موظف من كارته.' } : null;
  }
};
function guideFor(route) { try { return GUIDES[route] && S.me ? GUIDES[route]() : null; } catch (e) { console.error('guide', e); return null; } }
function renderGuide() {
  const el = $('#guide'); if (!el) return;
  const g = guideFor(S.route);
  el.classList.toggle('hidden', !g);
  if (!g) { el.innerHTML = ''; return; }
  el.innerHTML = '<span class="gi">' + icon(g.ic, 24) + '</span><div class="gt"><b dir="auto">' + esc(g.t) + '</b><span class="gs" dir="auto">' + esc(g.s) + '</span></div>' + (g.btn ? '<button class="btn" id="guideBtn">' + esc(g.btn) + ic('chevL', 16) + '</button>' : '');
  const b = $('#guideBtn'); if (b) b.onclick = g.run;
}
