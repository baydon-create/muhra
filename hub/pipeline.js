'use strict';
/* ───────── CONTENT PIPELINE (خط الإنتاج) ─────────
   One card = one piece, from idea to publish, in five steps:
     1 الفكرة  →  2 السكريبت  →  3 التصوير  →  4 المونتاج والاعتماد  →  5 النشر
   A step is finished completely before the next one starts: its checklist must be complete to close it.
   A closed step is read-only. It can only be revised: a logged change, with a reason, to something that is
   already there. A revision never fills a blank or adds an entry, so a later step can't send work back for new details.
   The database enforces the same rules (hq_step_complete, hq_step_approve, hq_content_revise, hq_content_guard);
   REQ below mirrors hq_step_missing so the checklist shows what the server will check.
   Shoots and Maha Studio live here too: the call sheet is part of step 3, and Studio cards are private + faceless. */

const STEPS = [
  { k: 'idea', n: 'الفكرة', st: ['idea'], c: 'idea', verb: 'ابدأ السكريبت' },
  { k: 'script', n: 'السكريبت', st: ['script'], c: 'script', verb: 'جاهز للتصوير' },
  { k: 'shoot', n: 'التصوير', st: ['shoot'], c: 'shoot', verb: 'للمونتاج' },
  { k: 'edit', n: 'المونتاج والاعتماد', st: ['edit', 'review'], c: 'edit' },
  { k: 'publish', n: 'النشر', st: ['approved', 'scheduled', 'posted'], c: 'approved' }
];
const STEP_I = Object.fromEntries(STEPS.map((s, i) => [s.k, i]));
const STEP_M = Object.fromEntries(STEPS.map(s => [s.k, s]));
const stepOf = stage => (STEPS.find(s => s.st.includes(stage)) || STEPS[0]).k;
const stepName = k => (STEP_M[k] || SM[k] || { n: k }).n;
const SUBSTATE = { review: 'بانتظار الاعتماد', approved: 'جاهز للنشر', scheduled: 'مجدول', posted: 'منشور' };
const gateOf = (it, s) => (it.gates || {})[s] || null;
const PRODUCT_PILLARS = ['إطلاق منتج', 'تنسيقات', 'عروض', 'آراء عملاء / UGC'];
const blank = v => v == null || String(v).trim() === '';
const isUrl = v => /^https?:\/\//.test(String(v || ''));
const cs = it => it.call_sheet || {};

/* What closing a step needs. Same list as hq_step_missing in the database. */
const REQ_LABEL = {
  title: 'العنوان', owner: 'المسؤول', hook: 'الهوك', goal: 'الهدف', pillar: 'المحور', platforms: 'المنصات', publish_date: 'موعد النشر المستهدف', product: 'المنتج',
  script: 'السكريبت أو الشوت ليست', caption_draft: 'مسودة الكابشن',
  footage_note: 'أنهي فوتيج هنستخدم', cs_date: 'يوم التصوير', cs_location: 'اللوكيشن', cs_talent: 'مين قدام الكاميرا', cs_outfits: 'اللبس والقطع', shots_done: 'كل اللقطات اتصورت', drive_link: 'فولدر الخام', no_face: '«مفيش وش» في كل لقطة',
  edit_link: 'لينك المونتاج النهائي', caption: 'الكابشن النهائي', cover_url: 'الكوفر', face_ok: 'المونتاج اتراجع فريم فريم: مفيش وش'
};
const reqLabel = k => REQ_LABEL[k] || (k.startsWith('pub_') ? 'لينك ' + (PLATFORMS[k.slice(4)] || k.slice(4)) + ' بعد النشر' : k);
function REQ(it, step) {
  const r = [], add = (k, ok) => r.push({ k, ok: !!ok });
  if (step === 'idea') {
    add('title', !blank(it.title)); add('owner', it.owner); add('hook', !blank(it.hook)); add('goal', !blank(it.goal)); add('pillar', !blank(it.pillar));
    add('platforms', (it.platforms || []).length); add('publish_date', it.publish_date);
    if (PRODUCT_PILLARS.includes(it.pillar)) add('product', (it.product_ids || []).length || !blank(it.product));
  } else if (step === 'script') {
    add('script', !blank(it.script) || (it.shots || []).length);
    if (it.type !== 'story') add('caption_draft', !blank(it.caption_draft));
  } else if (step === 'shoot') {
    if (it.footage_source === 'existing') add('footage_note', !blank(it.footage_note));
    else {
      add('cs_date', !blank(cs(it).date)); add('cs_location', !blank(cs(it).location)); add('cs_talent', !blank(cs(it).talent)); add('cs_outfits', !blank(cs(it).outfits));
      if ((it.shots || []).length) add('shots_done', (it.shots || []).every(x => x.done));
    }
    add('drive_link', isUrl(it.drive_link));
    if (it.faceless && (it.shots || []).length) add('no_face', (it.shots || []).every(x => x.no_face));
  } else if (step === 'edit') {
    add('edit_link', isUrl(it.edit_link));
    if (it.type !== 'story') add('caption', !blank(it.caption));
    if (['reel', 'tiktok'].includes(it.type)) add('cover_url', isUrl(it.cover_url));
    if (it.faceless) add('face_ok', it.face_ok);
  } else if (step === 'publish') {
    (it.platforms || []).forEach(p => add('pub_' + p, isUrl(((it.publish || {})[p] || {}).url)));
  }
  return r;
}
const missingOf = (it, step) => REQ(it, step).filter(x => !x.ok).map(x => x.k);
const daysIn = it => Math.max(0, -dayDiff(String(it.stage_at || it.created_at).slice(0, 10)));

/* Pills shared by every card in the hub (see ccard in core.js) */
function cardFlags(it) {
  let h = '';
  if (it.private) h += '<span class="pill stu-priv" title="خاص: استوديو مها">' + ic('key', 12) + ' خاص</span>';
  if (it.faceless) h += '<span class="pill" title="من غير وش في أي فريم">' + ic('eye', 12) + ' من غير وش</span>';
  if (DONE_STAGES.includes(it.stage) || it.stage === 'review') return h;
  const m = missingOf(it, stepOf(it.stage)).length;
  h += m ? '<span class="pill gap-n" title="ناقص قبل ما الخطوة تتقفل">ناقص ' + m + '</span>' : '<span class="pill okp" title="الخطوة جاهزة تتقفل">' + ic('check', 12) + ' جاهزة</span>';
  const d = daysIn(it);
  if (d >= 1) h += '<span class="pill' + (d >= 5 ? ' late' : d >= 3 ? ' soon' : '') + '" title="من ساعة ما دخل الخطوة دي">' + d + ' يوم</span>';
  return h;
}

/* Errors from the step functions, in words */
function stepErr(error) {
  const m = String((error && error.message) || '');
  if (m.startsWith('missing:')) return 'لسه ناقص: ' + m.slice(8).split(',').map(reqLabel).join('، ');
  if (/step_locked/.test(m)) return 'الخطوة دي مقفولة. التعديل بس من «تعديل»';
  if (/use_steps/.test(m)) return 'الكارت بيتنقل بقفل الخطوة بس';
  if (/revise_blank/.test(m)) return 'مينفعش تملا خانة فاضية في خطوة مقفولة: التعديل بيغير اللي موجود بس';
  if (/revise_adds/.test(m)) return 'التعديل مينفعش يضيف حاجة جديدة لخطوة مقفولة';
  if (/revise_empties/.test(m)) return 'مينفعش تمسح خانة أساسية';
  if (/reason_required/.test(m)) return 'اكتب سبب التعديل';
  if (/only_approvers/.test(m)) return 'الاعتماد لـ ' + approverNames() + ' بس';
  if (/not_shoot_day/.test(m)) return '«اتصورت» بتتعلم في خطوة التصوير';
  if (/not_current_step|already_in_review|not_in_review/.test(m)) return 'الكارت اتحرك. افتحه تاني';
  if (/studio_only/.test(m)) return 'الكروت الخاصة لأعضاء الاستوديو بس';
  if (/unknown_member/.test(m)) return 'في اسم في الكارت مش من الفريق. حدّث الصفحة واختار تاني';
  if (/bad_url/.test(m)) return 'الرابط مش صحيح';
  return 'لم يتم الحفظ. حاول مرة أخرى';
}
async function reloadItem(it) {
  const { data } = await sb.from('hq_content').select('*').eq('id', it.id).maybeSingle();
  if (data) Object.assign(it, data);
  return it;
}
async function stepRpc(fn, args, it) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) { console.error(error); toast(stepErr(error), 4200); return null; }
  if (it) await reloadItem(it);
  return data || {};
}
const teamOf = it => [it.owner, ...(it.helpers || [])];

/* ───────── studio access (private cards) ───────── */
S.studio = { ok: false, members: [] };
async function loadStudioAccess() {
  const { data: ok } = await sb.rpc('hq_studio_ok');
  S.studio.ok = !!ok;
  if (S.studio.ok) { const { data } = await sb.from('hq_studio_members').select('member_id'); S.studio.members = (data || []).map(m => m.member_id); }
}

/* ───────── VIEW: the pipeline board ───────── */
const PIPE_COLS = STEPS.map(s => ({ k: s.k, n: (STEP_I[s.k] + 1) + ' · ' + s.n, st: s.k === 'publish' ? ['approved', 'scheduled'] : s.st, c: s.c }));
const PIPE_TABS = [
  { k: 'active', n: 'شغال', st: ['idea', 'script', 'shoot', 'edit', 'review', 'approved', 'scheduled'] },
  ...STEPS.map(s => ({ k: s.k, n: s.n, st: s.k === 'publish' ? ['approved', 'scheduled'] : s.st })),
  { k: 'posted', n: 'منشور', st: ['posted'] }, { k: 'all', n: 'الكل', st: null }
];
const PERIODS = [[7, 'آخر 7 أيام'], [30, 'آخر 30 يوم'], [90, 'آخر 90 يوم'], [0, 'كل الوقت']];
const postedDay = i => String(i.posted_at || i.publish_date || i.created_at || '').slice(0, 10);
const inPeriod = (i, days) => !days || i.stage !== 'posted' || dayDiff(postedDay(i)) >= -days;

function pcard(it) {
  const sub = SUBSTATE[it.stage] && it.stage !== 'posted' ? '<span class="stage-tag" style="--c:var(--s-' + it.stage + ')">' + SUBSTATE[it.stage] + '</span>' : '';
  return '<div class="card ccard compact pcard" data-open="' + it.id + '" tabindex="0">' + (itemImg(it) ? itemThumb(it) : '') + '<div class="grow"><div class="t" dir="auto">' + esc(it.title) + '</div><div class="meta">' + sub +
    '<span class="pill">' + typeIc(it.type, 13) + ' ' + (TYPES[it.type] || '') + '</span>' + cardFlags(it) + dueInfo(it) +
    (it.changes_note && it.stage === 'edit' ? '<span class="pill late">تعديلات</span>' : '') + '</div></div>' + (it.owner ? av(it.owner) : '') + '</div>';
}

function viewPipeline(v) {
  const f = S.board;
  const wide = window.innerWidth >= 1000;
  const view = wide ? f.view : 'list';
  const pool = S.items.filter(i => (!f.mine || i.owner === S.me.id || (i.helpers || []).includes(S.me.id)) && (!f.type || i.type === f.type) &&
    (!f.priv || (f.priv === 'private' ? i.private : !i.private)));
  const posted = pool.filter(i => i.stage === 'posted' && inPeriod(i, f.period || 30));
  const working = pool.filter(i => !['posted'].includes(i.stage));
  let html = '';
  const rule = '<div class="pipe-rule">' + ic('lock', 15) + '<span><b>كل خطوة بتخلص كلها قبل اللي بعدها.</b> الخطوة اللي اتقفلت مبتتعدلش غير بـ«تعديل» متسجل، ومن غير ما نضيف حاجة جديدة.</span></div>';
  html += '<div class="toolbar ptool">' +
    (wide ? '<div class="seg" role="tablist"><button class="' + (view === 'board' ? 'on' : '') + '" data-view="board">' + ic('board') + 'لوحة</button><button class="' + (view === 'list' ? 'on' : '') + '" data-view="list">' + ic('tasks') + 'قائمة</button></div>' : '') +
    '<div class="seg"><button class="' + (f.mine ? '' : 'on') + '" data-mine="0">الكل</button><button class="' + (f.mine ? 'on' : '') + '" data-mine="1">شغلي</button></div>' +
    '<select class="mini" id="typeF" aria-label="النوع"><option value="">كل الأنواع</option>' + Object.entries(TYPES).map(([k, n]) => '<option value="' + k + '"' + (f.type === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
    (S.studio.ok ? '<select class="mini" id="privF" aria-label="الخاص"><option value="">عادي + خاص</option><option value="team"' + (f.priv === 'team' ? ' selected' : '') + '>الفريق بس</option><option value="private"' + (f.priv === 'private' ? ' selected' : '') + '>استوديو مها (خاص)</option></select>' : '') +
    '<span class="muted small ptool-sum">' + working.length + ' شغال · <span' + (pool.some(isLate) ? ' class="late-n"' : '') + '>' + pool.filter(isLate).length + ' متأخر</span></span>' +
    (S.studio.ok ? '<span class="grow"></span><button class="btn ghost sm" id="fGuide">' + ic('eye', 15) + ' دليل من غير وش</button><button class="btn ghost sm" id="stuMem">' + ic('key', 15) + ' مين يشوف الخاص</button>' : '') + '</div>';

  if (view === 'board') {
    html += '<div class="kanban fit">' + PIPE_COLS.map(c => {
      const col = pool.filter(i => c.st.includes(i.stage)).sort((a, b) => (a.publish_date || a.due_date || '9999').localeCompare(b.publish_date || b.due_date || '9999'));
      return '<section class="kcol" style="--c:var(--s-' + c.c + ')"><h3><span>' + c.n + '</span><span class="kn">' + col.length + '</span></h3><div class="kbody">' +
        (col.map(pcard).join('') || '<div class="kempty">لا يوجد</div>') + '</div></section>';
    }).join('') + '</div>';
    html += '<button class="postedbar" data-golist="posted">' + ic('ads') + '<span>منشور</span><b>' + posted.length + '</b><span class="muted">في آخر ' + (f.period || 30) + ' يوم</span><span class="grow"></span><span class="seeall">عرض في القائمة</span></button>';
  } else {
    const tab = PIPE_TABS.find(t => t.k === f.lstage) || PIPE_TABS[0];
    const count = t => pool.filter(i => (!t.st || t.st.includes(i.stage)) && inPeriod(i, f.period)).length;
    html += '<div class="ltabs">' + PIPE_TABS.map(t => '<button class="' + (t.k === tab.k ? 'on' : '') + '" data-lstage="' + t.k + '">' + t.n + ' <span class="c">' + count(t) + '</span></button>').join('') +
      '<span class="grow"></span>' + ((tab.k === 'posted' || tab.k === 'all') ? '<select class="mini" id="periodF">' + PERIODS.map(([d, n]) => '<option value="' + d + '"' + (+f.period === d ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' : '') + '</div>';
    let rows = pool.filter(i => (!tab.st || tab.st.includes(i.stage)) && inPeriod(i, f.period));
    const key = { title: i => i.title || '', stage: i => SI[i.stage], type: i => i.type || '', owner: i => firstName(i.owner) || '', date: i => (i.stage === 'posted' ? postedDay(i) : (i.publish_date || i.due_date || '9999')) };
    const kf = key[f.sort] || key.date;
    rows.sort((a, b) => { const x = kf(a), y = kf(b); return (x > y ? 1 : x < y ? -1 : 0) * f.dir; });
    const total = rows.length; rows = rows.slice(0, f.limit);
    const th = (k, n, cls) => '<th class="' + (cls || '') + '"><button data-sort="' + k + '" class="' + (f.sort === k ? 'on' : '') + '">' + n + (f.sort === k ? (f.dir > 0 ? ' ↓' : ' ↑') : '') + '</button></th>';
    if (!total) html += '<div class="empty">مفيش محتوى هنا</div>';
    else if (wide) {
      html += '<div class="card ptable"><table class="tb"><thead><tr>' + th('title', 'العنوان') + th('stage', 'الخطوة') + th('type', 'النوع') + th('owner', 'المسؤول') + th('date', tab.k === 'posted' ? 'اتنشر' : 'النشر', 'dcol') + '</tr></thead><tbody>' +
        rows.map(i => '<tr data-open="' + i.id + '"' + (isLate(i) ? ' class="is-late"' : '') + '><td class="tt"><bdi>' + esc(i.title) + '</bdi> ' + cardFlags(i) + (isLate(i) ? ' <span class="pill late">متأخر</span>' : '') + '</td><td>' + stageTag(i.stage) + '</td><td class="muted">' + typeIc(i.type) + ' ' + (TYPES[i.type] || '') + '</td><td>' + (i.owner ? '<span class="who">' + av(i.owner) + esc(firstName(i.owner)) + '</span>' : '<span class="muted">—</span>') + '</td><td class="dcol">' + (kf(i) && kf(i) !== '9999' ? fmtShort(kf(i)) : '<span class="muted">—</span>') + '</td></tr>').join('') +
        '</tbody></table></div>';
    } else html += '<div class="list">' + rows.map(i => ccard(i)).join('') + '</div>';
    if (total > rows.length) html += '<button class="btn more" id="moreRows">عرض المزيد · ' + (total - rows.length) + ' باقي</button>';
  }
  v.innerHTML = html + rule;
  v.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { f.view = b.dataset.view; lsS('hq.boardView', f.view); renderAll(); });
  v.querySelectorAll('[data-mine]').forEach(b => b.onclick = () => { f.mine = b.dataset.mine === '1'; f.limit = 50; renderAll(); });
  v.querySelectorAll('[data-lstage]').forEach(b => b.onclick = () => { f.lstage = b.dataset.lstage; f.limit = 50; if (f.lstage === 'posted') { f.sort = 'date'; f.dir = -1; } else if (f.sort === 'date') f.dir = 1; renderAll(); });
  v.querySelectorAll('[data-golist]').forEach(b => b.onclick = () => { f.view = 'list'; f.lstage = 'posted'; f.sort = 'date'; f.dir = -1; f.limit = 50; lsS('hq.boardView', 'list'); renderAll(); });
  v.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => { const k = b.dataset.sort; f.dir = f.sort === k ? -f.dir : 1; f.sort = k; renderAll(); });
  v.querySelectorAll('.pcard').forEach(el => el.onkeydown = e => { if (e.key === 'Enter') openItem(el.dataset.open); });
  const pf = $('#periodF'); if (pf) pf.onchange = e => { f.period = +e.target.value; f.limit = 50; renderAll(); };
  const mr = $('#moreRows'); if (mr) mr.onclick = () => { f.limit += 50; renderAll(); };
  $('#typeF').onchange = e => { f.type = e.target.value; f.limit = 50; renderAll(); };
  const pv = $('#privF'); if (pv) pv.onchange = e => { f.priv = e.target.value; f.limit = 50; if (S.route === 'studio' && f.priv !== 'private') go('content'); else renderAll(); };
  const fg = $('#fGuide'); if (fg) fg.onclick = () => openFacelessGuide();
  const sm = $('#stuMem'); if (sm) sm.onclick = () => studioMembers();
}

/* ───────── THE CARD ─────────
   Header: the five steps. Below: who owns it (always editable), then the step being viewed:
   the current step is editable with its checklist; a closed step is read-only with «تعديل»;
   a later step only shows what it will need. */
S.viewStep = {}; S.revising = null;
async function openItem(id) {
  const it = S.items.find(x => x.id === id);
  if (!it) { const { data } = await sb.from('hq_content').select('*').eq('id', id).maybeSingle(); if (!data) return toast('المحتوى غير موجود'); S.items.unshift(data); return openItem(id); }
  S.openId = id;
  if (location.hash !== '#item=' + id) history.replaceState(null, '', '#item=' + id);
  renderSheet(it);
  loadThread(id);
}
const viewedStep = it => S.viewStep[it.id] && STEP_I[S.viewStep[it.id]] !== undefined ? S.viewStep[it.id] : stepOf(it.stage);
function curStepKey(it) { return it && S.openId === it.id ? viewedStep(it) : stepOf(it ? it.stage : 'idea'); }

/* Field specs per step. k is a column, or cs.<key> for the call sheet. */
const FIELD_SPECS = {
  idea: [
    { k: 'type', t: 'type', l: 'النوع' },
    { k: 'platforms', t: 'platforms', l: 'المنصات' },
    { k: 'pillar', t: 'select', l: 'المحور', opts: PILLARS },
    { k: 'product_ids', t: 'products', l: 'المنتج' },
    { k: 'hook', t: 'text', l: 'الهوك (أول ثانيتين)', ph: 'الجملة اللي توقف السكرول' },
    { k: 'goal', t: 'area', l: 'الهدف', ph: 'المحتوى ده عشان إيه؟ بيع، وعي، ثقة… ومين الجمهور؟', rows: 2 },
    { k: 'publish_date', t: 'date', l: 'موعد النشر المستهدف' },
    { k: 'brief', t: 'area', l: 'تفاصيل الفكرة (اختياري)', ph: 'الإحساس المطلوب، أي تفاصيل تانية', rows: 3 },
    { k: 'ref_url', t: 'ref', l: 'المرجع (اختياري)' },
    { k: 'faceless', t: 'bool', l: 'من غير وش في أي فريم', hint: 'زي استوديو مها: كل لقطة لازم تتأكد إن مفيش فيها وش' },
    { k: 'private', t: 'bool', l: 'خاص: استوديو مها', hint: 'بيشوفه أعضاء الاستوديو بس', studio: true }
  ],
  script: [
    { k: 'script', t: 'area', l: 'السكريبت', ph: 'المشهد 1: …\nالمشهد 2: …\nأو الفويس أوفر كامل', rows: 7 },
    { k: 'shots', t: 'shots', l: 'الشوت ليست' },
    { k: 'onscreen', t: 'area', l: 'الكلام اللي على الشاشة', ph: 'كلمات قصيرة فوق الفيديو', rows: 2 },
    { k: 'caption_draft', t: 'area', l: 'مسودة الكابشن', ph: 'الكابشن والهاشتاجات (بيتنقل للمونتاج ويتظبط هناك)', rows: 4 }
  ],
  shoot: [
    { k: 'footage_source', t: 'footage', l: 'الفوتيج' },
    { k: 'cs.date', t: 'date', l: 'يوم التصوير', cs: true },
    { k: 'cs.time', t: 'text', l: 'ميعاد الحضور', ph: 'مثال: 9:00 ص', cs: true },
    { k: 'cs.location', t: 'text', l: 'اللوكيشن', ph: 'الاستوديو / العنوان / ركن البيت', cs: true },
    { k: 'cs.location_url', t: 'url', l: 'رابط الخريطة', cs: true },
    { k: 'cs.talent', t: 'text', l: 'مين قدام الكاميرا', ph: 'الموديل، مها (من غير وش)، إيدين بس…', cs: true },
    { k: 'cs.outfits', t: 'area', l: 'اللبس والقطع', ph: 'كل لبسة بالقطع والإكسسوارات', rows: 2, cs: true },
    { k: 'cs.props', t: 'text', l: 'البروبس والمعدات', ph: 'ترايبود، رينج لايت، بوكس مهرة…', cs: true },
    { k: 'cs.notes', t: 'area', l: 'ملاحظات يوم التصوير', rows: 2, cs: true },
    { k: 'footage_note', t: 'area', l: 'أنهي فوتيج؟ (من أنهي تصوير، فين على Drive، أنهي لقطات)', rows: 2, existing: true },
    { k: 'shots', t: 'shotsday', l: 'اللقطات' },
    { k: 'drive_link', t: 'url', l: 'فولدر الخام على Drive' }
  ],
  edit: [
    { k: 'edit_link', t: 'url', l: 'لينك المونتاج النهائي' },
    { k: 'cover_url', t: 'cover', l: 'الكوفر' },
    { k: 'caption', t: 'caption', l: 'الكابشن النهائي', rows: 5 },
    { k: 'face_ok', t: 'bool', l: 'اتفرجت على المونتاج فريم فريم: مفيش وش ولا انعكاس', faceless: true }
  ],
  publish: []
};
const specVal = (it, f) => f.cs ? cs(it)[f.k.slice(3)] : it[f.k];
const specShown = (it, f) => !(f.studio && !S.studio.ok && !it.private) && !(f.faceless && !it.faceless) &&
  !(f.cs && it.footage_source === 'existing') && !(f.existing && it.footage_source !== 'existing');
const hasVal = v => Array.isArray(v) ? v.length > 0 : typeof v === 'boolean' ? true : !blank(v);

/* One field. mode: edit (current step), ro (closed or later step), rev (revising a closed step) */
function fieldHtml(it, f, mode) {
  const v = specVal(it, f), key = f.k, lbl = '<label class="lb">' + f.l + '</label>';
  const dis = mode === 'ro' || (mode === 'rev' && !hasVal(v));
  const attr = (mode === 'rev' ? 'data-rv="' + key + '"' : 'data-pf="' + key + '"') + (dis ? ' disabled' : '');
  const revHint = mode === 'rev' && !hasVal(v) && !['bool', 'shotsday'].includes(f.t) ? '<div class="muted small">فاضية: مينفعش تتملا في خطوة مقفولة</div>' : '';
  if (mode === 'ro') {
    if (f.t === 'products') return lbl + ((it.product_ids || []).length ? productsBlock(it.product_ids, 'item:' + it.id, true).replace(/^<div class="sectitle">[\s\S]*?<\/div>/, '') : '<div class="muted small">—</div>');
    if (f.t === 'platforms') return lbl + '<div class="roval">' + ((it.platforms || []).map(p => PLATFORMS[p] || p).join('، ') || '—') + '</div>';
    if (f.t === 'type') return lbl + '<div class="roval">' + typeIc(it.type) + ' ' + (TYPES[it.type] || '—') + '</div>';
    if (f.t === 'bool') return v ? '<div class="roval okline">' + ic('check', 14) + ' ' + f.l + '</div>' : '';
    if (f.t === 'ref') return safeUrl(v) ? lbl + linkCard(v) : '';
    if (f.t === 'footage') return lbl + '<div class="roval">' + (FOOTAGE[v || 'new_shoot'] || '—') + '</div>';
    if (f.t === 'shots' || f.t === 'shotsday') return (it.shots || []).length ? lbl + shotsHtml(it, 'ro') : '';
    if (f.t === 'cover') return lbl + (isUrl(v) ? '<a class="cover" href="' + esc(safeUrl(v)) + '" target="_blank" rel="noopener" style="background-image:url(\'' + esc(safeUrl(v)) + '\')"></a>' : '<div class="muted small">—</div>');
    if (f.t === 'url') return lbl + (isUrl(v) ? '<a class="roval" href="' + esc(safeUrl(v)) + '" target="_blank" rel="noopener" dir="ltr">' + esc(String(v).replace(/^https?:\/\//, '').slice(0, 60)) + '</a>' : '<div class="muted small">—</div>');
    if (f.t === 'date') return lbl + '<div class="roval">' + (v ? fmtDay(String(v).slice(0, 10)) : '—') + '</div>';
    return lbl + (blank(v) ? '<div class="muted small">—</div>' : '<div class="roval" dir="auto">' + esc(v) + '</div>');
  }
  if (f.t === 'type') return lbl + '<select class="inp" ' + attr + '>' + Object.entries(TYPES).map(([k, n]) => '<option value="' + k + '"' + (k === it.type ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>';
  if (f.t === 'select') return lbl + '<select class="inp" ' + attr + '><option value="">—</option>' + f.opts.map(o => '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select>';
  if (f.t === 'platforms') return lbl + '<div class="toggles" data-plats="' + mode + '">' + Object.entries(PLATFORMS).map(([k, n]) => '<button type="button" class="tg ' + ((it.platforms || []).includes(k) ? 'on' : '') + '" data-p="' + k + '">' + n + '</button>').join('') + '</div>';
  if (f.t === 'products') return mode === 'rev'
    ? lbl + productsBlock(it.product_ids, 'item:' + it.id, true).replace(/^<div class="sectitle">[\s\S]*?<\/div>/, '') + ((it.product_ids || []).length ? '<button type="button" class="btn sm" data-revprod="1" style="margin-top:6px">تغيير القطع</button>' : '<div class="muted small">فاضية: مينفعش تتملا في خطوة مقفولة</div>')
    : productsBlock(it.product_ids, 'item:' + it.id) + (PRODUCT_PILLARS.includes(it.pillar) ? '' : '<div class="muted small" style="margin-top:4px">مش لازم منتج للمحور ده</div>');
  if (f.t === 'bool') return '<label class="boolrow' + (dis && mode !== 'rev' ? ' dis' : '') + '"><input type="checkbox" ' + (mode === 'rev' ? 'data-rv="' + key + '"' : 'data-pfb="' + key + '"') + (v ? ' checked' : '') + '><span><b>' + f.l + '</b>' + (f.hint ? '<span class="muted small">' + f.hint + '</span>' : '') + '</span></label>';
  if (f.t === 'area' || f.t === 'caption') return lbl + '<textarea dir="auto" class="inp" ' + attr + ' rows="' + (f.rows || 3) + '" placeholder="' + esc(f.ph || '') + '">' + esc(v || '') + '</textarea>' + revHint +
    (f.t === 'caption' ? '<div class="row" style="justify-content:space-between;margin-top:4px"><span class="muted small lat" data-capn>' + (v || '').length + ' / 2200</span>' + (mode === 'edit' && blank(v) && !blank(it.caption_draft) ? '<button type="button" class="btn sm ghost" data-capdraft>انسخ مسودة السكريبت</button>' : '') + '</div>' : '');
  if (f.t === 'ref') return lbl + (safeUrl(v) ? linkCard(v) : '') + '<input class="inp" ' + attr + ' dir="ltr" style="margin-top:8px" value="' + esc(v || '') + '" placeholder="رابط ريل أو بوست أو تيك توك">' + revHint;
  if (f.t === 'footage') return lbl + '<div class="seg" id="ftSrc">' + Object.entries(FOOTAGE).map(([k, n]) => '<button type="button" data-fs="' + k + '" class="' + ((v || 'new_shoot') === k ? 'on' : '') + '"' + (mode === 'rev' ? ' disabled' : '') + '>' + n + '</button>').join('') + '</div>';
  if (f.t === 'shots') return lbl + shotsHtml(it, mode === 'rev' ? 'rev' : 'plan');
  if (f.t === 'shotsday') return (it.shots || []).length ? lbl + shotsHtml(it, mode === 'rev' ? 'ro' : 'day') : '';
  if (f.t === 'cover') return lbl + '<div class="linkrow">' + (isUrl(v) ? '<a class="cover sm" href="' + esc(safeUrl(v)) + '" target="_blank" rel="noopener" style="background-image:url(\'' + esc(safeUrl(v)) + '\')"></a>' : '') +
    '<input class="inp" ' + attr + ' dir="ltr" value="' + esc(v || '') + '" placeholder="رابط صورة الكوفر">' + (mode === 'edit' ? '<button type="button" class="btn" data-coverup>' + ic('image', 15) + ' رفع</button>' : '') + '</div>' + revHint;
  const type = f.t === 'date' ? 'date' : 'text';
  return lbl + '<div class="linkrow"><input class="inp" type="' + type + '" ' + attr + (f.t === 'url' ? ' dir="ltr"' : ' dir="auto"') + ' value="' + esc(type === 'date' ? String(v || '').slice(0, 10) : (v || '')) + '" placeholder="' + esc(f.ph || (f.t === 'url' ? 'https://…' : '')) + '">' +
    (f.t === 'url' && isUrl(v) ? '<a class="btn" href="' + esc(safeUrl(v)) + '" target="_blank" rel="noopener">فتح</a>' : '') + '</div>' + revHint;
}
const FOOTAGE = { new_shoot: 'تصوير جديد', existing: 'فوتيج قديم موجود' };

/* The shot list: plan (script step: write it), day (shoot step: tick it), rev (revise titles / remove), ro */
function shotsHtml(it, mode) {
  const shots = it.shots || [], fl = it.faceless;
  let h = shots.length ? '<div class="shots">' + shots.map((x, i) => {
    const fr = typeof FRM !== 'undefined' && FRM[x.framing];
    const meta = (x.framing ? '<span class="pill">' + esc(x.framing) + (fr ? ' · ' + esc(fr.n) : '') + '</span>' : '') + (x.corner && CORNERS[x.corner] ? '<span class="pill">' + ic('pin', 12) + ' ' + esc(CORNERS[x.corner].n) + '</span>' : '') +
      (fl ? (x.no_face ? '<span class="pill okp">' + ic('check', 12) + ' مفيش وش</span>' : '<span class="pill soon">' + ic('eye', 12) + ' لسه</span>') : '');
    if (mode === 'plan') return '<div class="shot"><span class="shotn">' + (i + 1) + '</span><div class="grow"><input dir="auto" class="inp shot-t" data-shot="' + esc(x.id) + '" data-k="title" value="' + esc(x.title || '') + '" placeholder="وصف اللقطة">' +
      (fl ? '<div class="shot-meta"><select class="mini" data-shot="' + esc(x.id) + '" data-k="framing"><option value="">الكادر: —</option>' + FRAMINGS.map(fr => '<option value="' + fr.k + '"' + (fr.k === x.framing ? ' selected' : '') + '>' + fr.k + ' · ' + fr.n + '</option>').join('') + '</select>' +
        '<select class="mini" data-shot="' + esc(x.id) + '" data-k="corner"><option value="">الركن: —</option>' + Object.entries(CORNERS).map(([k, c]) => '<option value="' + k + '"' + (k === x.corner ? ' selected' : '') + '>' + k + ' · ' + c.n + '</option>').join('') + '</select></div>' +
        (fr ? '<div class="stu-how small"><b>' + fr.k + ':</b> ' + esc(fr.how) + (fr.risk ? '<br><span class="stu-risk">' + ic('alert', 12) + ' ' + esc(fr.risk) + '</span>' : '') + '</div>' : '') : '') +
      '<input dir="auto" class="inp shot-n" data-shot="' + esc(x.id) + '" data-k="note" value="' + esc(x.note || '') + '" placeholder="ملاحظة: زاوية، حركة، إضاءة، جملة هتتقال…"></div>' +
      '<div class="shot-ord"><button type="button" class="xbtn" data-shmove="' + esc(x.id) + '" data-dir="-1"' + (i ? '' : ' disabled') + ' aria-label="لفوق">▲</button><button type="button" class="xbtn" data-shmove="' + esc(x.id) + '" data-dir="1"' + (i < shots.length - 1 ? '' : ' disabled') + ' aria-label="لتحت">▼</button><button type="button" class="xbtn" data-shrm="' + esc(x.id) + '" aria-label="حذف">' + ic('x', 14) + '</button></div></div>';
    if (mode === 'rev') return '<div class="shot"><span class="shotn">' + (i + 1) + '</span><div class="grow"><input dir="auto" class="inp shot-t" data-rvshot="' + esc(x.id) + '" value="' + esc(x.title || '') + '"></div><button type="button" class="xbtn" data-rvshrm="' + esc(x.id) + '" aria-label="شيل اللقطة">' + ic('x', 14) + '</button></div>';
    if (mode === 'day') return '<div class="shot' + (x.done ? ' is-done' : '') + '"><button type="button" class="chk' + (x.done ? ' on' : '') + '" data-shdone="' + esc(x.id) + '" aria-pressed="' + !!x.done + '" aria-label="اتصورت">' + ic('check', 14) + '</button><div class="grow"><b class="shot-tt" dir="auto">' + esc(x.title || 'لقطة') + '</b>' +
      (x.note ? '<div class="muted small" dir="auto">' + esc(x.note) + '</div>' : '') + (meta ? '<div class="shot-meta">' + meta + '</div>' : '') +
      (fl ? '<button type="button" class="stu-face' + (x.no_face ? ' on' : '') + '" data-shface="' + esc(x.id) + '" aria-pressed="' + !!x.no_face + '">' + ic(x.no_face ? 'check' : 'eye', 15) + ' ' + (x.no_face ? 'اتأكدت: مفيش وش ولا انعكاس' : 'اتفرجت على اللقطة ومفيش وش؟ دوس هنا') + '</button>' : '') + '</div></div>';
    return '<div class="shot mini' + (x.done ? ' is-done' : '') + '"><span class="shotn">' + (i + 1) + '</span><div class="grow"><b class="shot-tt" dir="auto">' + esc(x.title || 'لقطة') + '</b>' + (x.note ? '<div class="muted small" dir="auto">' + esc(x.note) + '</div>' : '') + (meta ? '<div class="shot-meta">' + meta + '</div>' : '') + '</div>' + (x.done ? '<span class="pill okp">' + ic('check', 12) + ' اتصورت</span>' : '') + '</div>';
  }).join('') + '</div>' : (mode === 'plan' ? '<div class="muted small">مفيش لقطات لسه. اكتب السكريبت، أو قسّمه لقطات هنا.</div>' : '');
  if (mode === 'plan') h += '<div class="linkrow" style="margin-top:8px"><input class="inp" id="shotNew" dir="auto" placeholder="لقطة جديدة: مثال — الموديل ماشية بالعباية في الشارع">' +
    (fl ? '<select class="mini" id="shotNewF">' + FRAMINGS.map(fr => '<option value="' + fr.k + '">' + fr.k + ' · ' + fr.n + '</option>').join('') + '</select>' : '') + '<button type="button" class="btn" id="shotAdd">إضافة</button></div>';
  return h;
}

/* Publish step: one row per platform */
function publishHtml(it, mode) {
  const pub = it.publish || {};
  if (!(it.platforms || []).length) return '<div class="muted small">مفيش منصات محددة في الفكرة.</div>';
  return '<div class="pubrows">' + it.platforms.map(p => {
    const x = pub[p] || {}, live = isUrl(x.url);
    if (mode !== 'edit') return '<div class="pubrow"><b>' + (PLATFORMS[p] || p) + '</b><span class="grow">' + (x.date ? fmtDay(x.date) : '<span class="muted">—</span>') + '</span>' + (live ? '<a class="btn sm" href="' + esc(safeUrl(x.url)) + '" target="_blank" rel="noopener">' + ic('link', 14) + ' البوست</a>' : '<span class="pill soon">لسه</span>') + '</div>';
    return '<div class="pubrow edit' + (live ? ' live' : '') + '"><b>' + (PLATFORMS[p] || p) + (live ? ' <span class="pill okp">' + ic('check', 12) + ' اتنشر</span>' : x.date ? ' <span class="pill info">مجدول</span>' : '') + '</b>' +
      '<div class="pubin"><input type="date" class="inp" data-pubd="' + p + '" value="' + esc(x.date || it.publish_date || '') + '" aria-label="يوم النشر"><input class="inp" dir="ltr" data-pubu="' + p + '" value="' + esc(x.url || '') + '" placeholder="لينك البوست بعد ما يتنشر"><button type="button" class="btn" data-pubsave="' + p + '">حفظ</button></div></div>';
  }).join('') + '</div><div class="muted small" style="margin-top:6px">حط اليوم لما يتجدول، واللينك لما يتنشر. لما كل المنصات يبقى ليها لينك، الكارت بيبقى «منشور» والخطوة بتتقفل.</div>';
}

/* Notes, links and files of a step (stage_data). Older cards keep entries under review/approved/scheduled/posted. */
const STEP_DATA_KEYS = { idea: ['idea'], script: ['script'], shoot: ['shoot'], edit: ['edit', 'review'], publish: ['publish', 'approved', 'scheduled', 'posted'] };
function stepData(it, step) {
  const out = { notes: [], links: [], files: [] };
  (STEP_DATA_KEYS[step] || [step]).forEach(k => { const d = (it.stage_data || {})[k] || {}; if (d.notes) out.notes.push({ k, text: d.notes, by: d.notes_by, at: d.notes_at }); out.links.push(...(d.links || []).map(x => ({ ...x, _k: k }))); out.files.push(...(d.files || []).map(x => ({ ...x, _k: k }))); });
  return out;
}
function attachHtml(it, step, mode) {
  const d = stepData(it, step), own = (it.stage_data || {})[step] || {};
  const who = (by, at) => '<span class="muted small">' + esc(firstName(by)) + (at ? ' · ' + fmtTime(at) : '') + '</span>';
  const canRm = x => mode === 'edit' && (x.by === S.me.id || isAdmin());
  const links = d.links.map(l => isSocialLink(l.url)
    ? '<div class="lrow rich"><div class="grow">' + (l.label && l.label !== 'رابط' ? '<b class="small">' + esc(l.label) + '</b>' : '') + linkCard(l.url, { compact: true }) + '<div>' + who(l.by, l.at) + '</div></div>' + (canRm(l) ? '<button type="button" class="xbtn" data-srm="links" data-sk="' + l._k + '" data-sid="' + esc(l.id) + '" title="حذف">' + ic('x') + '</button>' : '') + '</div>'
    : '<div class="lrow"><a href="' + esc(safeUrl(l.url) || '#') + '" target="_blank" rel="noopener"><b>' + esc(l.label || 'رابط') + '</b><span dir="ltr">' + esc(l.url) + '</span></a>' + who(l.by, l.at) + (canRm(l) ? '<button type="button" class="xbtn" data-srm="links" data-sk="' + l._k + '" data-sid="' + esc(l.id) + '" title="حذف">' + ic('x') + '</button>' : '') + '</div>').join('');
  const files = d.files.map(f => { const u = safeUrl(f.url), img = /\.(jpe?g|png|webp|gif)$/i.test(f.name || u.split('?')[0]), vid = /\.(mp4|mov|webm|m4v)$/i.test(f.name || u);
    return '<a class="file" href="' + esc(u) + '" target="_blank" rel="noopener" title="' + esc((f.name || '') + ' · ' + firstName(f.by)) + '" style="' + (img ? 'background-image:url(\'' + esc(u) + '\')' : '') + '">' + (img ? '' : (vid ? ic('film') + '<br>' : ic('file') + '<br>') + esc((f.name || '').slice(0, 22))) + (canRm(f) ? '<button type="button" class="x" data-srm="files" data-sk="' + f._k + '" data-sid="' + esc(f.id) + '">×</button>' : '') + '</a>'; }).join('');
  if (mode !== 'edit') {
    if (!d.notes.length && !d.links.length && !d.files.length) return '';
    return '<div class="sectitle">مرفقات الخطوة</div>' + d.notes.map(n => '<div class="roval" dir="auto" style="white-space:pre-wrap">' + esc(n.text) + '<div>' + who(n.by, n.at) + '</div></div>').join('') + links + (files ? '<div class="files" style="margin-top:8px">' + files + '</div>' : '');
  }
  const olderNotes = d.notes.filter(n => n.k !== step);
  return '<details class="cdet attach"' + (d.links.length || d.files.length || d.notes.length ? ' open' : '') + '><summary><span>ملاحظات ومرفقات الخطوة</span><span class="muted small">' + (d.links.length + d.files.length) + '</span></summary>' +
    olderNotes.map(n => '<div class="roval" dir="auto" style="white-space:pre-wrap">' + esc(n.text) + '</div>').join('') +
    '<label class="lb">ملاحظات</label><textarea dir="auto" class="inp" data-snote="' + step + '" rows="2" placeholder="أي حاجة تخص الخطوة دي">' + esc(own.notes || '') + '</textarea>' +
    '<label class="lb">روابط <span class="muted small">(' + d.links.length + ')</span></label>' + links +
    '<div class="slinkadd"><input class="inp" id="slLabel" placeholder="اسم الرابط"><input class="inp" id="slUrl" dir="ltr" placeholder="https://…"><button type="button" class="btn" id="slAdd">+ إضافة رابط</button></div>' +
    '<label class="lb">ملفات <span class="muted small">(' + d.files.length + ')</span></label><div class="files">' + files +
    '<label class="file add" id="sfAdd">+</label><label class="file add shop" id="sfProd" title="صور من منتجات Shopify">' + ic('bag') + '<br><small>Shopify</small></label></div>' +
    '<div class="muted small" style="margin-top:6px">صور أو فيديو لحد 50MB. الفيديوهات الكبيرة: اضغطها من «ضغط الملفات» أو حط رابط Drive.</div></details>';
}

function stepPanel(it, step) {
  const cur = stepOf(it.stage), si = STEP_I[step], ci = STEP_I[cur], g = gateOf(it, step);
  const closed = !!g || si < ci, revising = S.revising && S.revising.id === it.id && S.revising.step === step;
  const specs = FIELD_SPECS[step].filter(f => specShown(it, f));
  let h = '<div class="spanel2 step-' + step + '"><div class="sphead"><span class="spnum">' + (si + 1) + '</span><div class="grow"><b>' + STEP_M[step].n + '</b><div class="muted small">' +
    (closed ? (g ? 'اتقفلت · ' + esc(firstName(g.by)) + ' · ' + fmtTime(g.at) : 'اتقفلت') : si === ci ? (SUBSTATE[it.stage] || 'الخطوة الحالية') : 'لسه مابدأتش') + '</div></div>' +
    (closed && !revising ? '<span class="pill">' + ic('lock', 12) + ' مقفولة</span>' : '') + '</div>';
  if (revising) {
    h += '<div class="alert warn" style="margin-top:8px">' + ic('edit', 15) + ' <span><b>تعديل خطوة مقفولة.</b> غيّر اللي موجود بس. الخانات الفاضية مبتتملاش، ومفيش حاجة جديدة بتتضاف. التعديل بيتسجل باسمك وبالسبب.</span></div>';
    h += step === 'publish' ? '<div class="muted small">النشر اتقفل. لو لينك غلط، ابعته في التعليقات للمدير.</div>' : specs.map(f => fieldHtml(it, f, 'rev')).join('');
    h += '<label class="lb">سبب التعديل</label><input class="inp" id="rvReason" dir="auto" placeholder="مثال: غلطة في اسم القطعة">' +
      '<div class="row" style="gap:8px;margin-top:12px"><button type="button" class="btn pri grow" id="rvSave">حفظ التعديل</button><button type="button" class="btn" id="rvCancel">إلغاء</button></div>';
    return h + '</div>';
  }
  if (closed) {
    h += step === 'publish' ? publishHtml(it, 'ro') : specs.map(f => fieldHtml(it, f, 'ro')).join('');
    h += attachHtml(it, step, 'ro');
    if (step !== 'publish') h += '<button type="button" class="btn sm" id="rvStart" style="margin-top:14px">' + ic('edit', 14) + ' تعديل (تصحيح اللي موجود)</button>';
    return h + '</div>';
  }
  if (si > ci) {
    const req = REQ(it, step).map(x => reqLabel(x.k));
    return h + '<div class="muted small" style="margin-top:6px">الخطوة دي بتبدأ لما «' + STEP_M[cur].n + '» تتقفل.</div>' + (req.length ? '<div class="sectitle">هتحتاج</div><ul class="reqlist future">' + req.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '') + '</div>';
  }
  // the current step
  const req = REQ(it, step);
  if (step === 'edit' && it.changes_note) h += '<div class="alert warn"><b>تعديلات مطلوبة على المونتاج:</b> ' + esc(it.changes_note) + '</div>';
  if (it.stage === 'review') h += '<div class="alert info">' + ic('eye', 15) + ' المونتاج عند ' + esc(approverNames()) + ' للاعتماد. التعديل دلوقتي بيرجعه لـ«المونتاج».</div>';
  h += step === 'publish' ? publishHtml(it, 'edit') : specs.map(f => fieldHtml(it, f, 'edit')).join('');
  if (req.length) h += '<div class="sectitle">قبل ما الخطوة تتقفل <span class="muted small">' + req.filter(x => x.ok).length + ' من ' + req.length + '</span></div><ul class="reqlist">' +
    req.map(x => '<li class="' + (x.ok ? 'ok' : '') + '">' + ic(x.ok ? 'check' : 'x', 13) + ' ' + esc(reqLabel(x.k)) + '</li>').join('') + '</ul>';
  h += attachHtml(it, step, 'edit');
  return h + '</div>';
}

function renderSheet(it) {
  const root = $('#sheetRoot'), cur = stepOf(it.stage), view = viewedStep(it), ci = STEP_I[cur];
  const titleLocked = !!gateOf(it, 'idea');
  let alert = '';
  if (isLate(it)) alert += '<div class="alert bad">متأخر عن الموعد</div>';
  if (it.publish_folder_id) alert += '<div class="alert ' + (it.stage === 'posted' ? 'ok' : 'warn') + '">' + ic('folder') + ' ' + (it.stage === 'posted' ? 'اتنشر من طابور النشر التلقائي' : 'في طابور النشر التلقائي' + (it.publish_date ? ' ليوم ' + esc(fmtDay(it.publish_date)) : '')) +
    ' · <a href="https://drive.google.com/drive/folders/' + encodeURIComponent(it.publish_folder_id) + '" target="_blank" rel="noopener">فتح الفولدر</a></div>';
  const rail = '<div class="prail" role="tablist">' + STEPS.map((s, i) => {
    const st = gateOf(it, s.k) || i < ci ? 'done' : i === ci ? (it.stage === 'posted' ? 'done' : 'cur') : 'next';
    return '<button type="button" role="tab" aria-selected="' + (s.k === view) + '" class="' + st + (s.k === view ? ' on' : '') + '" data-vstep="' + s.k + '"><span class="pn">' + (st === 'done' ? ic('lock', 12) : i + 1) + '</span><span>' + s.n + '</span></button>';
  }).join('') + '</div>';
  const sc = $('#sheetRoot .sb'), top = sc && S._sheetScroll === it.id ? sc.scrollTop : 0;
  root.innerHTML = '<div class="' + overlayCls('panel') + '" id="ov"><div class="sheet"><div class="sh">' + stageTag(it.stage) + (it.private ? '<span class="pill stu-priv">' + ic('key', 13) + ' خاص</span>' : '') + (it.faceless ? '<span class="pill">' + ic('eye', 13) + ' من غير وش</span>' : '') + '<span class="grow"></span>' +
    '<button class="btn ghost sm" id="copyLink" title="نسخ الرابط">' + ic('link') + '</button><button class="btn ghost sm" id="x">' + ic('x') + '</button></div><div class="sb">' +
    (titleLocked ? '<div class="titleinp" dir="auto">' + esc(it.title) + '</div>' : '<input dir="auto" class="titleinp" data-pf="title" value="' + esc(it.title) + '">') +
    rail + alert +
    '<details class="cdet"><summary><span>المسؤول والمساعدين</span><span class="muted small">' + esc(firstName(it.owner)) + (it.due_date ? ' · تسليم ' + fmtShort(it.due_date) : '') + '</span></summary>' +
    '<div class="g2"><div><label class="lb">المسؤول عن الكارت من الفكرة للنشر</label><select class="inp" data-own="owner">' + (it.owner && S.teamMap[it.owner] && !S.teamMap[it.owner].active ? '<option value="' + esc(it.owner) + '" selected>' + esc(nameOf(it.owner)) + (S.teamMap[it.owner].kind === 'former' ? ' (سابق)' : ' (موقوف)') + '</option>' : '') + S.team.map(m => '<option value="' + m.id + '"' + (m.id === it.owner ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select></div>' +
    '<div><label class="lb">تسليم الخطوة الحالية قبل</label><input type="date" class="inp" data-own="due_date" value="' + esc(it.due_date || '') + '"></div></div>' +
    '<label class="lb">مساعدين</label><div class="toggles" id="helpers">' + S.team.filter(m => m.id !== it.owner).map(m => '<button type="button" class="tg ' + ((it.helpers || []).includes(m.id) ? 'on' : '') + '" data-h="' + m.id + '">' + av(m.id) + esc(firstName(m.id)) + '</button>').join('') + '</div></details>' +
    stepPanel(it, view) +
    linkedTasksBlock(it) +
    '<div class="sectitle">التعليقات</div><div id="thread"><div class="muted small">…</div></div>' +
    '<div class="linkrow" style="margin-top:8px"><textarea dir="auto" class="inp" id="cText" rows="1" placeholder="اكتب تعليق… (اذكر الشخص بـ @)" style="min-height:44px"></textarea><button class="btn pri" id="cSend">إرسال</button></div>' +
    '<div class="sectitle">السجل</div><div id="acts" class="small"></div>' +
    ((isAdmin() || it.created_by === S.me.id) ? '<div style="margin-top:22px"><button class="btn bad sm" id="archive">أرشفة</button></div>' : '') +
    '</div><div class="sf" id="actions">' + footerActions(it, view) + '</div></div></div>';
  S._sheetScroll = it.id;
  const s2 = $('#sheetRoot .sb'); if (s2 && top) s2.scrollTop = top;
  bindSheet(it, view);
}
const rerenderSheet = it => { if (S.openId !== it.id) return; renderSheet(it); loadThread(it.id); };

function footerActions(it, view) {
  const cur = stepOf(it.stage), s = it.stage;
  if (view !== cur) return '<button class="btn grow" data-act="gocur">' + ic('arrow', 15) + ' للخطوة الحالية: ' + STEP_M[cur].n + '</button>';
  const miss = missingOf(it, cur).length, mtag = miss ? ' <span class="pill gap-n">ناقص ' + miss + '</span>' : '';
  if (['idea', 'script', 'shoot'].includes(s)) {
    const nx = STEPS[STEP_I[cur] + 1];
    return '<button class="btn pri grow' + (miss ? ' soft' : '') + '" data-act="complete">' + ic('lock', 15) + ' اقفل «' + STEP_M[cur].n + '» وابدأ «' + nx.n + '»' + mtag + '</button>';
  }
  if (s === 'edit') return '<button class="btn pri grow' + (miss ? ' soft' : '') + '" data-act="complete">ابعت للاعتماد' + mtag + '</button>' + (isApprover() ? '<button class="btn ok" data-act="approve">اعتماد مباشر</button>' : '');
  if (s === 'review') return isApprover() ? '<button class="btn ok grow" data-act="approve">' + ic('lock', 15) + ' اعتماد وقفل المونتاج</button><button class="btn bad" data-act="changes">طلب تعديل</button>' : '<div class="muted small grow" style="text-align:center;padding:8px">مستني اعتماد ' + esc(approverNames()) + '</div>';
  if (s === 'approved' || s === 'scheduled') return '<div class="muted small grow" style="text-align:center;padding:8px">سجّل كل منصة فوق: اليوم واللينك</div>';
  return '<div class="muted small grow" style="text-align:center;padding:8px">منشور' + (it.posted_at ? ' · ' + fmtTime(it.posted_at) : '') + '</div>';
}

/* ───────── actions ───────── */
async function completeStep(it) {
  const step = stepOf(it.stage), miss = missingOf(it, step);
  if (miss.length) { S.viewStep[it.id] = step; rerenderSheet(it); return toast('قبل ما «' + STEP_M[step].n + '» تتقفل لسه ناقص: ' + miss.map(reqLabel).join('، '), 4500); }
  if (step !== 'edit' && !confirm('بعد القفل، «' + STEP_M[step].n + '» مبتتعدلش غير بـ«تعديل» متسجل، ومفيش حاجة جديدة بتتضاف لها. تقفلها؟')) return;
  const r = await stepRpc('hq_step_complete', { p_item: it.id, p_step: step }, it); if (!r) return;
  if (step === 'edit') { push(approverIds(), '👀 مونتاج للاعتماد', it.title); toast('اتبعت للاعتماد'); }
  else { const nx = stepOf(it.stage); push(teamOf(it), '🔒 «' + STEP_M[step].n + '» اتقفلت → ' + STEP_M[nx].n, it.title); toast('اتقفلت «' + STEP_M[step].n + '». دلوقتي: ' + STEP_M[nx].n); }
  delete S.viewStep[it.id];
  rerenderSheet(it); renderAllBg();
}
async function approveItem(it) {
  if (!it) return;
  const r = await stepRpc('hq_step_approve', { p_item: it.id }, it); if (!r) return;
  push(teamOf(it), '✅ اتعتمد: جاهز للنشر', it.title); toast('اتعتمد. الخطوة الجاية: النشر');
  delete S.viewStep[it.id]; rerenderSheet(it); renderAll();
}
async function askChanges(it) {
  if (!it) return;
  const note = prompt('إيه التعديلات المطلوبة على المونتاج «' + it.title + '»؟\n(التعديلات على المونتاج بس. الفكرة والسكريبت والتصوير مقفولين)');
  if (!note || !note.trim()) return;
  const r = await stepRpc('hq_step_changes', { p_item: it.id, p_note: note.trim() }, it); if (!r) return;
  push(teamOf(it), '✏️ تعديلات على المونتاج', it.title + ': ' + note.trim()); toast('اتبعت طلب التعديل');
  rerenderSheet(it); renderAll();
}
async function savePublish(it, p) {
  const d = $('[data-pubd="' + p + '"]'), u = $('[data-pubu="' + p + '"]');
  const url = u.value.trim(), date = d.value || null;
  if (url && !safeUrl(url)) return toast('الرابط مش صحيح');
  if (!url && !date) return toast('حط يوم النشر أو اللينك');
  const was = it.stage;
  const r = await stepRpc('hq_publish_platform', { p_item: it.id, p_platform: p, p_date: date, p_url: safeUrl(url) || null }, it); if (!r) return;
  if (it.stage === 'posted' && was !== 'posted') { push([...teamOf(it), ...approverIds()], '📣 اتنشر', it.title); toast('اتنشر على كل المنصات. الكارت اتقفل'); }
  else toast('اتسجل ' + (PLATFORMS[p] || p));
  rerenderSheet(it); renderAllBg();
}
async function shotOp(it, op, entry, id) {
  const { data, error } = await sb.rpc('hq_shot_patch', { p_item: it.id, p_op: op, p_entry: entry || null, p_id: id || null });
  if (error) { console.error(error); toast(stepErr(error), 3500); return false; }
  it.shots = data || []; return true;
}
async function stagePatch(it, args) {
  const { data, error } = await sb.rpc('hq_stage_patch', Object.assign({ p_item: it.id }, args));
  if (error) { console.error(error); toast(stepErr(error)); return false; }
  it.stage_data = data || it.stage_data;
  return true;
}
/* Plain field save (current step only; the database refuses fields of a closed step) */
async function saveField(it, key, val) {
  let patch;
  if (key.startsWith('cs.')) { const c = Object.assign({}, cs(it)); if (val == null) delete c[key.slice(3)]; else c[key.slice(3)] = val; patch = { call_sheet: c }; }
  else patch = { [key]: val };
  const prev = Object.fromEntries(Object.keys(patch).map(k => [k, it[k]]));
  Object.assign(it, patch);
  const { error } = await sb.from('hq_content').update(patch).eq('id', it.id);
  if (error) { Object.assign(it, prev); console.error(error); toast(stepErr(error), 3500); return false; }
  toast('تم الحفظ', 900);
  return true;
}

function bindSheet(it, view) {
  const root = $('#sheetRoot'), cur = stepOf(it.stage), keepTop = () => rerenderSheet(it);
  $('#x').onclick = closeSheet;
  $('#ov').onclick = e => { if (e.target.id === 'ov') closeSheet(); };
  $('#copyLink').onclick = () => { const u = location.origin + location.pathname + '#item=' + it.id; navigator.clipboard ? navigator.clipboard.writeText(u).then(() => toast('تم نسخ الرابط')) : prompt('الرابط', u); };
  $$('[data-vstep]', root).forEach(b => b.onclick = () => { S.viewStep[it.id] = b.dataset.vstep; if (S.revising && S.revising.id === it.id) S.revising = null; keepTop(); });
  // ownership: always editable
  $$('[data-own]', root).forEach(el => el.addEventListener('change', async () => {
    const k = el.dataset.own, v = el.value || null; if ((it[k] || null) === v) return;
    const prevOwner = it.owner;
    if (await updateItem(it.id, { [k]: v })) {
      if (k === 'owner' && v && v !== prevOwner) { push([v], '📌 كارت عليك من الفكرة للنشر', it.title); logAct(it.id, 'owner', null, null, nameOf(v)); keepTop(); }
      renderAllBg();
    }
  }));
  $$('#helpers [data-h]', root).forEach(b => b.onclick = async () => {
    const id = b.dataset.h, h = new Set(it.helpers || []); h.has(id) ? h.delete(id) : h.add(id);
    b.classList.toggle('on'); await updateItem(it.id, { helpers: [...h] }, true); if (h.has(id)) push([id], '🤝 اتضفت كمساعد', it.title); renderAllBg();
  });
  // current-step fields
  $$('[data-pf]', root).forEach(el => el.addEventListener('change', async () => {
    const k = el.dataset.pf; let v = el.value.trim();
    if (k === 'title' && !v) { el.value = it.title; return; }
    if ((k === 'ref_url' || k.endsWith('_link') || k === 'cover_url' || k === 'cs.location_url') && v && !safeUrl(v)) { el.value = specVal(it, { k, cs: k.startsWith('cs.') }) || ''; return toast('الرابط لازم يبدأ بـ https://'); }
    v = v === '' ? null : v;
    if ((specVal(it, { k, cs: k.startsWith('cs.') }) || null) === v) return;
    const patchExtra = k === 'ref_url' ? { ref_thumb: null, ref_source: null } : null;
    if (patchExtra) Object.assign(it, patchExtra);
    if (!(await saveField(it, k, v))) return;
    if (patchExtra) await sb.from('hq_content').update(patchExtra).eq('id', it.id);
    if (k === 'ref_url' && v) previewFor(v);
    if (['type', 'pillar', 'ref_url', 'cover_url', 'edit_link', 'drive_link', 'cs.location_url', 'publish_date'].includes(k)) keepTop(); else refreshChecklist(it);
    renderAllBg();
  }));
  $$('[data-pfb]', root).forEach(el => el.onchange = async () => {
    const k = el.dataset.pfb;
    if (k === 'private' && el.checked && !confirm('الكارت هيبقى خاص: بيشوفه أعضاء الاستوديو بس. تكمل؟')) { el.checked = false; return; }
    if (k === 'private' && !el.checked && !confirm('الكارت هيظهر لكل الفريق. تكمل؟')) { el.checked = true; return; }
    if (await saveField(it, k, el.checked)) { keepTop(); renderAllBg(); } else el.checked = !el.checked;
  });
  const cap = root.querySelector('[data-pf="caption"]'); if (cap) cap.addEventListener('input', () => { const c = root.querySelector('[data-capn]'); if (c) c.textContent = cap.value.length + ' / 2200'; });
  const cd = root.querySelector('[data-capdraft]'); if (cd) cd.onclick = async () => { if (await saveField(it, 'caption', it.caption_draft)) keepTop(); };
  const pl = root.querySelector('[data-plats="edit"]');
  if (pl) $$('[data-p]', pl).forEach(b => b.onclick = async () => {
    const p = new Set(it.platforms || []); p.has(b.dataset.p) ? p.delete(b.dataset.p) : p.add(b.dataset.p);
    if (await saveField(it, 'platforms', [...p])) keepTop();
  });
  $$('[data-fs]', root).forEach(b => b.onclick = async () => { if (b.disabled || (it.footage_source || 'new_shoot') === b.dataset.fs) return; if (await saveField(it, 'footage_source', b.dataset.fs)) keepTop(); });
  const cu = root.querySelector('[data-coverup]');
  if (cu) cu.onclick = async () => {
    const files = await pickFiles('image/*', false); if (!files.length) return;
    toast('جاري الرفع…', 1500);
    try { const r = await uploadFile(files[0], 'hq/' + it.id + '/cover'); if (await saveField(it, 'cover_url', r.url)) keepTop(); } catch (e) { console.error(e); toast('فشل الرفع'); }
  };
  bindProductsBlock(root, keepTop);
  // shots
  $$('[data-shot]', root).forEach(el => el.addEventListener('change', async () => {
    const k = el.dataset.k, v = el.value.trim(); if (k === 'title' && !v) return;
    if (await shotOp(it, 'update', { [k]: v || null }, el.dataset.shot)) { toast('تم الحفظ', 800); if (k === 'framing' || k === 'corner') keepTop(); else refreshChecklist(it); }
  }));
  $$('[data-shmove]', root).forEach(b => b.onclick = async () => { if (await shotOp(it, 'move', { dir: +b.dataset.dir }, b.dataset.shmove)) keepTop(); });
  $$('[data-shrm]', root).forEach(b => b.onclick = async () => { if (confirm('حذف اللقطة؟') && await shotOp(it, 'remove', null, b.dataset.shrm)) keepTop(); });
  $$('[data-shdone]', root).forEach(b => b.onclick = async () => { const x = (it.shots || []).find(s => s.id === b.dataset.shdone); if (x && await shotOp(it, 'update', { done: !x.done }, x.id)) keepTop(); });
  $$('[data-shface]', root).forEach(b => b.onclick = async () => { const x = (it.shots || []).find(s => s.id === b.dataset.shface); if (x && await shotOp(it, 'update', { no_face: !x.no_face }, x.id)) keepTop(); });
  const sa = $('#shotAdd'), sn = $('#shotNew');
  if (sa) { const add = async () => { const t = sn.value.trim(); if (!t) return sn.focus(); sa.disabled = true; const fr = $('#shotNewF'); if (await shotOp(it, 'add', { title: t, ...(fr ? { framing: fr.value } : {}) })) { keepTop(); setTimeout(() => $('#shotNew') && $('#shotNew').focus(), 50); } else sa.disabled = false; }; sa.onclick = add; sn.onkeydown = e => { if (e.key === 'Enter') add(); }; }
  // publish rows
  $$('[data-pubsave]', root).forEach(b => b.onclick = () => savePublish(it, b.dataset.pubsave));
  // step notes, links, files
  bindAttach(it, view);
  // revise
  const rs = $('#rvStart'); if (rs) rs.onclick = () => { S.revising = { id: it.id, step: view, shots: (it.shots || []).map(x => ({ ...x })), product_ids: [...(it.product_ids || [])], platforms: [...(it.platforms || [])] }; keepTop(); };
  if (S.revising && S.revising.id === it.id) bindRevise(it, view);
  // comments, archive, footer
  $('#cSend').onclick = () => sendComment(it);
  $('#cText').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendComment(it); });
  const ar = $('#archive'); if (ar) ar.onclick = async () => { if (!confirm('أرشفة «' + it.title + '»؟')) return; if (!(await updateItem(it.id, { stage: 'archived' }, true))) return; logAct(it.id, 'archived', it.stage, 'archived'); S.items = S.items.filter(x => x.id !== it.id); closeSheet(); renderAll(); toast('تمت الأرشفة'); };
  $$('#actions [data-act]', root).forEach(b => b.onclick = () => {
    const a = b.dataset.act;
    if (a === 'gocur') { delete S.viewStep[it.id]; return keepTop(); }
    if (a === 'complete') return completeStep(it);
    if (a === 'approve') return approveItem(it);
    if (a === 'changes') return askChanges(it);
  });
}
/* Re-draws just the checklist and footer after a save, so typing elsewhere isn't interrupted */
function refreshChecklist(it) {
  const step = stepOf(it.stage); if (viewedStep(it) !== step) return;
  const ul = $('#sheetRoot .reqlist:not(.future)'), req = REQ(it, step);
  if (ul) { ul.innerHTML = req.map(x => '<li class="' + (x.ok ? 'ok' : '') + '">' + ic(x.ok ? 'check' : 'x', 13) + ' ' + esc(reqLabel(x.k)) + '</li>').join(''); const t = ul.previousElementSibling; if (t && t.matches('.sectitle')) t.innerHTML = 'قبل ما الخطوة تتقفل <span class="muted small">' + req.filter(x => x.ok).length + ' من ' + req.length + '</span>'; }
  const act = $('#actions'); if (act) { act.innerHTML = footerActions(it, step); $$('#actions [data-act]').forEach(b => b.onclick = () => { const a = b.dataset.act; if (a === 'complete') completeStep(it); else if (a === 'approve') approveItem(it); else if (a === 'changes') askChanges(it); }); }
}
function bindAttach(it, step) {
  const root = $('#sheetRoot'), rer = () => rerenderSheet(it);
  const note = root.querySelector('[data-snote]');
  if (note) note.addEventListener('change', async () => { const t = note.value.trim(); if (t === (((it.stage_data || {})[step] || {}).notes || '')) return; if (await stagePatch(it, { p_stage: step, p_op: 'note', p_kind: 'notes', p_text: t })) toast('تم الحفظ', 1000); });
  const add = $('#slAdd');
  if (add) add.onclick = async () => {
    const label = $('#slLabel').value.trim(), url = safeUrl($('#slUrl').value.trim());
    if (!url) return toast('حط رابط صحيح يبدأ بـ https://');
    add.disabled = true;
    if (await stagePatch(it, { p_stage: step, p_op: 'add', p_kind: 'links', p_entry: { label: label || 'رابط', url } })) { logAct(it.id, 'files', null, null, 'رابط في «' + stepName(step) + '»: ' + (label || url)); toast('اتضاف الرابط'); rer(); } else add.disabled = false;
  };
  const sf = $('#sfAdd');
  if (sf) sf.onclick = async () => {
    const files = await pickFiles('image/*,video/*,application/pdf', true); if (!files.length) return;
    const big = files.find(f => f.size > 50 * 1024 * 1024); if (big) return toast('الملف «' + big.name + '» أكبر من 50MB: اضغطه أو حط رابط Drive', 4000);
    toast('جاري الرفع…', 1500); let n = 0;
    for (const f of files) { try { const r = await uploadFile(f, 'hq/' + it.id + '/' + step); if (await stagePatch(it, { p_stage: step, p_op: 'add', p_kind: 'files', p_entry: { name: r.name, url: r.url, type: r.type } })) n++; } catch (e) { console.error(e); toast('فشل رفع ' + f.name); } }
    if (n) { logAct(it.id, 'files', null, null, n + ' ملف في «' + stepName(step) + '»'); toast('اترفع ' + n + ' ملف'); rer(); }
  };
  const sp = $('#sfProd');
  if (sp) sp.onclick = async () => { const files = await pickProductImages(it.product_ids || [], 'صور منتج لخطوة «' + stepName(step) + '»'); if (files && files.length && await addProductImagesToItem(it, null, files, step)) rer(); };
  $$('[data-srm]', root).forEach(b => b.onclick = async e => { e.preventDefault(); e.stopPropagation(); if (!confirm('حذف؟')) return; if (await stagePatch(it, { p_stage: b.dataset.sk, p_op: 'remove', p_kind: b.dataset.srm, p_id: b.dataset.sid })) rer(); });
}
function bindRevise(it, step) {
  const root = $('#sheetRoot'), R = S.revising;
  const plats = root.querySelector('[data-plats="rev"]');
  if (plats) $$('[data-p]', plats).forEach(b => b.onclick = () => {
    const p = b.dataset.p, on = R.platforms.includes(p);
    if (!on && R.platforms.length >= (it.platforms || []).length) return toast('التعديل مينفعش يزوّد منصات. شيل منصة الأول لو عايز تبدّلها');
    R.platforms = on ? R.platforms.filter(x => x !== p) : [...R.platforms, p];
    b.classList.toggle('on', !on);
  });
  const rp = root.querySelector('[data-revprod]');
  if (rp) rp.onclick = async () => {
    const ids = await pickProducts(R.product_ids, 'تصحيح القطع (مينفعش تزيد عن ' + (it.product_ids || []).length + ')'); if (ids === null) return;
    if (ids.length > (it.product_ids || []).length) return toast('التعديل مينفعش يزوّد قطع جديدة');
    R.product_ids = ids; toast('القطع: ' + ids.map(id => (prod(id) || { title: id }).title).join('، '), 2500);
  };
  $$('[data-rvshrm]', root).forEach(b => b.onclick = () => { R.shots = R.shots.filter(x => x.id !== b.dataset.rvshrm); b.closest('.shot').remove(); });
  $('#rvCancel').onclick = () => { S.revising = null; rerenderSheet(it); };
  $('#rvSave').onclick = async () => {
    const reason = $('#rvReason').value.trim(); if (!reason) { $('#rvReason').focus(); return toast('اكتب سبب التعديل'); }
    const patch = {}, call = Object.assign({}, cs(it));
    let callChanged = false;
    $$('[data-rv]', root).forEach(el => {
      if (el.disabled) return;
      const k = el.dataset.rv, v = el.type === 'checkbox' ? el.checked : (el.value.trim() || null);
      if (k.startsWith('cs.')) { if ((call[k.slice(3)] || null) !== v) { call[k.slice(3)] = v; callChanged = true; } return; }
      if (el.type === 'checkbox' ? !!it[k] !== v : (it[k] || null) !== v) patch[k] = v;
    });
    if (callChanged) patch.call_sheet = call;
    if (step === 'idea') {
      if (R.platforms.join() !== (it.platforms || []).join()) patch.platforms = R.platforms;
      if (R.product_ids.join() !== (it.product_ids || []).join()) { patch.product_ids = R.product_ids; patch.product = R.product_ids[0] && prod(R.product_ids[0]) ? prod(R.product_ids[0]).title : it.product; }
    }
    if (step === 'script') {
      const titles = Object.fromEntries($$('[data-rvshot]', root).map(el => [el.dataset.rvshot, el.value.trim()]));
      const shots = R.shots.map(x => titles[x.id] ? { ...x, title: titles[x.id] } : x);
      if (JSON.stringify(shots) !== JSON.stringify(it.shots || [])) patch.shots = shots;
    }
    if (!Object.keys(patch).length) return toast('مفيش حاجة اتغيرت');
    $('#rvSave').disabled = true;
    const r = await stepRpc('hq_content_revise', { p_item: it.id, p_patch: patch, p_reason: reason }, it);
    if (!r) { $('#rvSave').disabled = false; return; }
    push(teamOf(it), '✏️ تعديل على «' + stepName(step) + '» (مقفولة)', it.title + ': ' + reason);
    S.revising = null; toast('اتسجل التعديل'); rerenderSheet(it); renderAllBg();
  };
}

/* ───────── who can see private cards ───────── */
function studioMembers() {
  const st = S.studio;
  const draw = () => '<div class="sh"><b class="grow">مين يشوف الكروت الخاصة</b><button class="btn ghost sm" id="x">' + ic('x') + '</button></div><div class="sb">' +
    '<div class="muted small" style="margin-bottom:10px">أعضاء الاستوديو بيشوفوا كروت استوديو مها الخاصة ويشتغلوا عليها. باقي الفريق مبيشوفهاش لحد ما الكارت يتعمل عام.</div><div class="card">' +
    S.team.map(m => { const on = st.members.includes(m.id); return '<div class="srow" style="cursor:default">' + av(m.id) + '<span class="grow"><b>' + esc(m.name) + '</b><span class="muted small"> · ' + esc(m.title || '') + '</span></span>' +
      (m.id === S.me.id ? '<span class="pill okp">انت</span>' : '<button class="btn sm' + (on ? ' bad' : '') + '" data-mem="' + m.id + '">' + (on ? 'شيل' : 'ضيف') + '</button>') + '</div>'; }).join('') + '</div></div>';
  const bind = () => {
    $('#x').onclick = closeSheet;
    $$('[data-mem]', $('#sheetRoot')).forEach(b => b.onclick = async () => {
      const id = b.dataset.mem, on = st.members.includes(id);
      if (!on && !confirm(nameOf(id) + ' هيشوف كل الكروت الخاصة. تكمل؟')) return;
      const { error } = on ? await sb.from('hq_studio_members').delete().eq('member_id', id) : await sb.from('hq_studio_members').insert({ member_id: id, added_by: S.me.id });
      if (error) { console.error(error); return toast('تعذر الحفظ'); }
      st.members = on ? st.members.filter(x => x !== id) : [...st.members, id];
      if (!on) push([id], '🔑 اتضفت لاستوديو مها', 'تقدر تشوف الكروت الخاصة في خط الإنتاج');
      sheet(draw()); bind();
    });
  };
  sheet(draw()); bind();
}
function openFacelessGuide() {
  sheet('<div class="sh"><b class="grow">دليل المحتوى من غير وش</b><button class="btn ghost sm" id="x">' + ic('x') + '</button></div><div class="sb">' + facelessGuideHtml() + '</div>', { wide: true });
  $('#x').onclick = closeSheet;
}

/* ───────── the faceless playbook (from Maha Studio) ───────── */
const FRAMINGS = [
  { k: 'F1', n: 'من الرقبة لتحت', how: 'الترايبود في مستوى الصدر، أول الكادر عند عضمة الترقوة، فيديو طولي', risk: 'لو مالت لقدام الدقن بتدخل الكادر. سيبي مسافة فوق' },
  { k: 'F2', n: 'المراية + الموبايل', how: 'مراية طويلة، الموبايل قدام الوش، الكاميرا الخلفية', risk: 'الموبايل بيتزحلق مع الحركة. ثبتي الكوع' },
  { k: 'F3', n: 'من ورا', how: 'الكاميرا ورا مها، ماشية بعيد أو بتلف ناحية الشباك', risk: 'لفة الراس بتبين البروفايل. لفي بالجسم بس' },
  { k: 'F4', n: 'الإيدين بس', how: 'من فوق أو من الجنب، الموبايل على بعد ٣٠–٤٠ سم', risk: 'انعكاس في ترابيزة إزاز أو شاشة موبايل' },
  { k: 'F5', n: 'سيلويت', how: 'قدام شباك منور، الإضاءة مقفولة على الشباك', risk: 'لو النور قليل البروفايل بيبان. خلي الصورة غامقة' },
  { k: 'F6', n: 'تفاصيل قريبة', how: 'الموبايل على بعد ١٠–١٥ سم من القماش، عدسة 2x، حركة بطيئة', risk: '' },
  { k: 'F7', n: 'دخول وخروج / الرجلين', how: 'الكاميرا على الأرض، مها بتدخل وتخرج من الكادر', risk: '' },
  { k: 'F8', n: 'من الشماعة للبس', how: 'القطعة على الشماعة للكاميرا، وبعدين جامب كت وهي لابساها (F1)', risk: '' },
  { k: 'F9', n: 'من فوق الكتف', how: 'الكاميرا ورا وفوق الكتف، بتبص على اللي مها بتعمله', risk: 'انعكاس الشاشة. استخدمي سكرينة مطفية أو وطي الإضاءة' },
  { k: 'F10', n: 'فلات لاي', how: 'الموبايل من فوق على السرير أو الأرض، اللبسة متفرودة', risk: '' }
];
const FRM = Object.fromEntries(FRAMINGS.map(f => [f.k, f]));
const CORNERS = {
  A: { n: 'ركن الشباك', use: 'تنسيقات، سيلويت، بداية الحكايات', light: 'نور النهار من الجنب' },
  B: { n: 'المراية الطويلة', use: 'تجربة اللبس، لبسة اليوم، المراية + الموبايل', light: 'الشباك ورا الكاميرا' },
  C: { n: 'الترابيزة / المكتب', use: 'إيدين، سكتش، تغليف، قماش، فلات لاي', light: 'الشباك + الإضاءة بالليل' }
};
function facelessGuideHtml() {
  const sec = (t, body) => '<div class="sectitle">' + t + '</div><div class="card pad stu-guide">' + body + '</div>';
  return sec('القاعدة الأساسية: مفيش وش',
    '<p>مها هي صوت مهرة وإيديها، مش وشها. حكاية مهرة بتقول إن العميلة هي «الوش والقلب والموديل» بتاع البراند، وإن صاحبة البراند متبينش وشها بيقول نفس الكلام.</p><ul>' +
    '<li>ولا جزء من الوش في أي فريم: لا دقن ولا عينين ولا شفايف ولا بروفايل، ولا انعكاس.</li>' +
    '<li>قبل التصوير بصي على كل سطح: المرايات، الشبابيك بالليل، شاشة التليفزيون، الترابيزات الإزاز، النضارات، شاشة الموبايل.</li>' +
    '<li>مسموح: من الرقبة لتحت، من ورا، الإيدين، سيلويت، المراية والموبايل قدام الوش، الرجلين والمشي، تفاصيل القماش.</li>' +
    '<li>كل لقطة ليها زرار «مفيش وش». خطوة التصوير مبتتقفلش غير لما كل اللقطات تتعلم، والمونتاج مبيتعتمدش غير لما يتراجع فريم فريم.</li>' +
    '<li>المونتير بيقص أو يعمل بلور لأي فريم غلط، وعمره ما يسيبه.</li></ul>') +
    sec('إزاي بنشتغل',
      '<ol><li><b>نخطط سوا يوم السبت:</b> نختار ٣ كروت خاصة من عمود «الفكرة» ونقفل فكرتها: الهوك، الهدف، القطع، ويوم النشر.</li><li><b>مها بتصور في البيت:</b> بعد ما السكريبت يتقفل، بتمشي على اللقطات وتعلّم كل لقطة «اتصورت» و«مفيش وش»، وتسجل الفويس أوفر لوحده وترفع الخام في فولدر.</li><li><b>المونتاج:</b> لو المونتير من برة الاستوديو، شيلوا «خاص» من الكارت عشان يشوفه.</li><li><b>الاتنين بيوافقوا:</b> مها على الوش والصوت، ومحمد على البراند والقطع والكابشن.</li><li><b>النشر:</b> إنستجرام وتيك توك، ٣ مرات في الأسبوع (الأحد تنسيقات، التلات حكاية، الخميس كواليس).</li></ol>') +
    sec('الكادرات المسموحة',
      '<div class="card ptable" style="box-shadow:none"><table class="tb"><thead><tr><th>الكود</th><th>الكادر</th><th>إزاي</th><th>خدي بالك</th></tr></thead><tbody>' +
      FRAMINGS.map(f => '<tr><td dir="ltr"><b>' + f.k + '</b></td><td>' + esc(f.n) + '</td><td class="muted">' + esc(f.how) + '</td><td>' + (f.risk ? '<span class="stu-risk">' + esc(f.risk) + '</span>' : '—') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<p class="muted small" style="margin-top:8px">الكاميرا الأمامية تنفع في F1 وF2 وF4، بس الخلفية أوضح. ابدئي التسجيل بريموت بلوتوث، أو من تطبيق Camera Remote لو معاكي Apple Watch.</p>') +
    sec('أركان البيت',
      '<div class="stu-corners">' + Object.entries(CORNERS).map(([k, c]) => '<div class="stu-cornercard"><span class="stu-corner">' + k + '</span><b>' + esc(c.n) + '</b><span class="muted small">' + esc(c.use) + '</span><span class="small">' + ic('zap', 12) + ' ' + esc(c.light) + '</span></div>').join('') + '</div>' +
      '<p class="small" style="margin-top:8px">خلي «بوكس مهرة» جنب الأركان: التغليف، ورق التيشو، عينات القماش، السكتش بوك، برفان، فازة. نفس الحاجات لما تتكرر بتخلي البراند كأنه مكان.</p>') +
    sec('المعدات (موبايل بس، حوالي ٢٠٠٠–٣٠٠٠ جنيه)',
      '<ul><li><b>ترايبود ١٦٠–١٨٠ سم بماسك موبايل</b> (٥٠٠–٩٠٠): الكادر من الرقبة لتحت محتاج طول.</li><li><b>ريموت بلوتوث</b> (١٠٠–٢٠٠): تبدئي وتوقفي من غير ما تروحي للموبايل.</li><li><b>مايك لاسلكي للآيفون</b> (٦٠٠–١٢٠٠، اتأكدي من نوع الفيشة USB-C ولا Lightning): صوت واضح للفويس أوفر.</li><li><b>LED أو رينج لايت بستاند</b> (٥٠٠–٩٠٠): للتصوير بالليل.</li><li><b>مراية طويلة، مكوة بخار، شماعة، دبابيس</b>: من البيت.</li></ul><p class="muted small">الأسعار تقريبية، اتأكدي قبل الشرا.</p>') +
    sec('إعدادات الآيفون',
      '<ul><li>الفيديو 4K على 30 fps (Settings ← Camera ← Record Video). 60 fps بس للقطات القماش البطيئة.</li><li>شغلي الـ Grid. لو بتصوري في أوضة واحدة شغلي Lock White Balance.</li><li>ثبتي الفوكس والإضاءة: دوسي كتير على اللبسة لحد ما يظهر AE/AF LOCK.</li><li>عدسة 1x للجسم و2x للتفاصيل. بلاش 0.5x عشان بتغير شكل الجسم.</li><li>امسحي العدسة كل مرة. أغلب الفيديوهات المش واضحة سببها بصمة.</li></ul>') +
    sec('يوم التصوير',
      '<b>قبل التسجيل</b><ul><li>الموبايل مشحون، فيه ١٠ جيجا فاضية على الأقل، و Do Not Disturb شغال.</li><li>العدسة نضيفة.</li><li>نور النهار (أحسن وقت من ١٠ الصبح لـ ٣ العصر)، والنور الأساسي مقفول.</li><li>القطع متكوية والتيكت متشال والإكسسوارات جاهزة.</li><li>الأوضة اتشافت: مفيش مراية أو إزاز أو شاشة ممكن تبين الوش.</li><li>علامات بالتيب على الأرض لمكان الترايبود في كل ركن.</li><li>الفويس أوفر يتسجل في أوضة هادية والمايك شغال.</li></ul>' +
      '<b>بعد التسجيل</b><ul><li>اتفرجي على كل كليب: وش؟ انعكاس؟ حاجات شخصية؟ وبعدين علّمي «مفيش وش».</li><li>سمي الكليبات برقم البوست واللقطة.</li><li>ارفعي في فولدر البوست وعلّمي أحسن تيكات.</li><li>أي فكرة جت وانتي بتصوري؟ اعمليلها كارت خاص جديد في «الفكرة».</li></ul>') +
    sec('حكاية مهرة',
      '<p>الحكاية متقسمة ٨ فصول، كل فصل كارت خاص في «الفكرة» (المحور: براند)، وكل فصل ريل ٣٠–٤٥ ثانية بصوت مها على إيديها. الفصل ٨ «إنتي الوش» بيشرح ليه صاحبة البراند مبتظهرش وشها، ويتثبت أول البروفايل.</p><p class="muted small">المصدر: <a href="https://www.muhrastore.com/pages/our-story" target="_blank" rel="noopener">صفحة Our Story</a></p>');
}

VIEWS.content = viewPipeline;
/* Maha Studio: the same pipeline, showing only the private (faceless) cards. */
VIEWS.studio = v => { const was = S.board.priv; S.board.priv = 'private'; try { viewPipeline(v); } finally { S.board.priv = was; } };
