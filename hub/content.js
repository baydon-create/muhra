'use strict';
/* Content pipeline: home, board, calendar, quick ideas, stats and the content card. */
/* ───────── VIEW: TODAY ───────── */
function viewHome(v) {
  const me = S.me.id, h = new Date().getHours();
  const openTasksN = S.tasks.filter(t => assigneesOf(t).includes(me) && t.status !== 'Done').length;
  const mine = S.items.filter(i => (i.owner === me || (i.helpers || []).includes(me)) && !['review', ...DONE_STAGES].includes(i.stage))
    .sort((a, b) => (a.due_date || a.publish_date || '9999').localeCompare(b.due_date || b.publish_date || '9999'));
  const changes = mine.filter(i => i.changes_note);
  const rest = mine.filter(i => !i.changes_note);
  const review = S.items.filter(i => i.stage === 'review');
  const waitingMine = S.items.filter(i => i.stage === 'review' && i.owner === me);
  const shown = new Set([...mine, ...(isApprover() ? review : []), ...waitingMine].map(i => i.id));
  const notReady = S.items.filter(i => !shown.has(i.id) && i.publish_date && dayDiff(i.publish_date) >= 0 && dayDiff(i.publish_date) <= 2 && !DONE_STAGES.includes(i.stage));
  const n = cntAr, on = k => S.items.filter(i => i.publish_date === k).length, posts = c => n(c, 'منشور واحد', 'منشورين', 'منشورات', 'منشور');
  const t0 = on(today()), t1 = on(addDays(today(), 1)), late = mine.filter(isLate).length + S.tasks.filter(t => assigneesOf(t).includes(me) && isOD(t)).length;
  const kpi = (v, l, cls, href, k) => '<a class="card kpi hk' + (cls ? ' ' + cls : '') + '" href="' + href + '"><div class="v">' + v + '</div><div class="l">' + ic(k, 16) + l + '</div></a>';
  const queue = focusQueue(), fc = homeFocus(queue);
  let html = '<section class="hero"><span class="shoe" aria-hidden="true">' + HORSESHOE + '</span><div><p class="hdate">' + fmtDay(today()) + '</p><h2>' + (h >= 4 && h < 12 ? 'صباح الخير' : 'مساء الخير') + ' يا <bdi>' + esc(firstName(me)) + '</bdi></h2>' +
    '<p>' + (t0 ? 'النهارده <a href="#/calendar">' + posts(t0) + '</a>' : 'مفيش نشر <a href="#/calendar">النهارده</a>') + (t1 ? '، وبكرة ' + posts(t1) + '.' : '، وبكرة لسه فاضي.') +
    (late ? ' وعليك <a href="#/tasks">' + n(late, 'حاجة واحدة متأخرة', 'حاجتين متأخرين', 'حاجات متأخرة', 'حاجة متأخرة') + '</a>.' : ' ومفيش حاجة متأخرة عليك.') + '</p></div>' + fc.now + fc.plan + '</section>';
  html += '<div class="kpis k4">' +
    kpi(mine.length, 'محتوى عليك', '', '#/content', 'board') +
    kpi(openTasksN, 'مهام مفتوحة', '', '#/tasks', 'tasks') +
    (isApprover() ? kpi(review.length, 'بانتظار موافقتك', review.length ? 'warnk' : '', '#/content', 'crown') : kpi(waitingMine.length, 'مستني الموافقة', waitingMine.length ? 'warnk' : '', '#/content', 'crown')) +
    kpi(notReady.length, 'نشر قريب ومش جاهز', notReady.length ? 'badk' : '', '#/calendar', 'cal') + '</div>';
  html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-work)">' + ic('cal', 16) + '</span>نشر الأسبوع<a class="seeall" href="#/calendar">التقويم</a></h2>' + weekStrip();
  html += (typeof pushBanner === 'function' ? pushBanner() : '');
  html += '<div class="hgrid"><div>';
  if (isApprover() && review.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-finance)">' + ic('crown', 16) + '</span>بانتظار موافقتك <span class="n">' + review.length + '</span></h2><div class="appr">' +
    review.map(i => ccard(i, { noStage: true, extra: '<div class="row"><button class="btn ok sm" data-approve="' + i.id + '">موافقة</button><button class="btn sm" data-changes="' + i.id + '">طلب تعديل</button></div>' })).join('') + '</div>';
  if (changes.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--bad)">' + ic('edit', 16) + '</span>تعديلات مطلوبة منك <span class="n">' + changes.length + '</span></h2><div class="list">' + changes.map(i => ccard(i, { extra: '<div class="alert warn" style="margin-top:7px;padding:7px 10px">' + esc(i.changes_note) + '</div>' })).join('') + '</div>';
  html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-work)">' + ic('board', 16) + '</span>مطلوب منك <span class="n">' + rest.length + '</span></h2>';
  html += rest.length ? '<div class="list">' + rest.map(i => ccard(i)).join('') + '</div>' : '<div class="empty">مفيش محتوى عليك دلوقتي. خد فكرة من <a href="#/ideas">الأبحاث</a> أو ابدأ فكرة جديدة.</div>';
  if (waitingMine.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-finance)">' + ic('clock', 16) + '</span>مستني الموافقة <span class="n">' + waitingMine.length + '</span></h2><div class="list">' + waitingMine.map(i => ccard(i)).join('') + '</div>';
  if (notReady.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--bad)">' + ic('alert', 16) + '</span>نشره خلال يومين ولسه مش جاهز <span class="n">' + notReady.length + '</span></h2><div class="list">' + notReady.map(i => ccard(i)).join('') + '</div>';
  html += '</div><div>';
  // Tasks, sign-offs and briefs live on the same home screen
  const myTasks = S.tasks.filter(t => assigneesOf(t).includes(me) && t.status !== 'Done')
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(a.deadline || '9999').localeCompare(String(b.deadline || '9999')));
  const toSign = S.tasks.filter(t => t.status === 'Done' && assigneesOf(t).includes(me) && !(t.signed_by || []).includes(me));
  const editReqs = isAdmin() ? S.tasks.filter(t => (t.edit_requests || []).some(r => dayDiff(String(r.created_at).slice(0, 10)) >= -7) && t.status !== 'Done') : [];
  const myBriefs = S.briefs.filter(b => (!b.assignees || !b.assignees.length || b.assignees.includes(me)) && dayDiff(String(b.created_at).slice(0, 10)) >= -3).slice(0, 4);
  if (myBriefs.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-research)">' + ic('crown', 16) + '</span>بريفات جديدة <span class="n">' + myBriefs.length + '</span><a class="seeall" href="#/briefs">الكل</a></h2><div class="list">' + myBriefs.map(briefMini).join('') + '</div>';
  html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-ops)">' + ic('tasks', 16) + '</span>مهامي <span class="n">' + myTasks.length + '</span><a class="seeall" href="#/tasks">كل المهام</a></h2>';
  html += myTasks.length ? '<div class="list">' + myTasks.slice(0, 8).map(t => taskCard(t)).join('') + '</div>' : '<div class="empty">مفيش مهام مفتوحة عليك</div>';
  if (toSign.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--h-ops)">' + ic('pen', 16) + '</span>محتاجة توقيعك <span class="n">' + toSign.length + '</span></h2><div class="list">' + toSign.map(t => taskCard(t)).join('') + '</div>';
  if (editReqs.length) html += '<h2 class="sec"><span class="hi" style="--hi:var(--bad)">' + ic('edit', 16) + '</span>طلبات تعديل على المهام <span class="n">' + editReqs.length + '</span></h2><div class="list">' + editReqs.map(t => taskCard(t)).join('') + '</div>';
  html += '</div></div>';
  v.innerHTML = html;
  if (typeof bindPushBanner === 'function') bindPushBanner(v);
  bindWeekStrip(v); bindFocus(v, queue);
  v.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => approveItem(S.items.find(x => x.id === b.dataset.approve)));
  v.querySelectorAll('[data-changes]').forEach(b => b.onclick = () => askChanges(S.items.find(x => x.id === b.dataset.changes)));
}
function weekStrip() {
  const t = today(); let cells = '';
  for (let d = 0; d < 7; d++) {
    const k = addDays(t, d), day = S.items.filter(i => i.publish_date === k), n = day.length, dt = new Date(k + 'T12:00:00');
    cells += '<button class="wd' + (n ? '' : ' gap') + (d === 0 ? ' today' : '') + '" data-day="' + k + '"><span class="dh"><span class="d">' + (d === 0 ? 'النهارده' : AR_DAYS[dt.getDay()]) + '</span><span class="n">' + dt.getDate() + '</span></span>' +
      '<span class="ths">' + (n ? day.slice(0, 3).map(i => { const u = itemImg(i); return '<i style="--c:var(--s-' + (SM[i.stage] ? i.stage : 'idea') + ')' + (u ? ';background-image:url(\'' + esc(u) + '\')' : '') + '">' + (u ? '' : typeIc(i.type, 16)) + '</i>'; }).join('') : ic('plus', 16)) + '</span>' +
      '<span class="c">' + (n > 3 ? n + ' منشورات' : n === 2 ? 'منشورين' : n === 3 ? '3 منشورات' : n ? 'منشور واحد' : 'فاضي') + '</span></button>';
  }
  return '<div class="week">' + cells + '</div>';
}
function bindWeekStrip(v) { v.querySelectorAll('[data-day]').forEach(el => el.onclick = () => { S.calStart = weekStart(el.dataset.day); go('calendar'); setTimeout(() => { const t = document.getElementById('day-' + el.dataset.day); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50); }); }

/* ───────── VIEW: CALENDAR ───────── */
function calCard(it) {
  const u = itemImg(it);
  return '<div class="calc" role="button" tabindex="0" data-open="' + it.id + '"><span class="im"' + (u ? ' style="background-image:url(\'' + esc(u) + '\')"' : '') + '>' + (u ? '' : typeIc(it.type, 20)) + '</span><span class="tt"><span dir="auto">' + esc(it.title) + '</span>' + stageTag(it.stage) + '</span></div>';
}
function viewCal(v) {
  if (!S.calStart) S.calStart = weekStart(today());
  if (S.publish === null && !S._pubLoading) { S._pubLoading = true; loadPublish().then(renderAll); }
  const st = S.calStart, end = addDays(st, 6);
  const planned = S.items.filter(i => i.publish_date >= st && i.publish_date <= end).length, now = st === weekStart(today());
  let html = '<div class="calbar"><b>' + fmtShort(st) + ' – ' + fmtShort(end) + '</b><span class="muted small">' + planned + ' منشور مخطط</span>' +
    (now ? '' : '<button class="btn sm" id="thisW">الأسبوع ده</button>') + '<div class="mnav"><button class="btn ghost sm" id="prevW" aria-label="الأسبوع اللي فات">' + ic('chevR') + '</button><button class="btn ghost sm" id="nextW" aria-label="الأسبوع الجاي">' + ic('chevL') + '</button></div></div><div class="cal">';
  for (let d = 0; d < 7; d++) {
    const k = addDays(st, d), list = S.items.filter(i => i.publish_date === k), past = dayDiff(k) < 0, gap = !list.length && !past;
    html += '<div class="card calday' + (gap ? ' gap' : '') + (past ? ' is-past' : '') + (k === today() ? ' is-today' : '') + '" id="day-' + k + '"><div class="hd"><span class="dn"><b>' + fmtDay(k) + '</b></span>' +
      publishChips(k) + S.items.filter(i => (i.call_sheet || {}).date === k && ['idea', 'script', 'shoot'].includes(i.stage)).map(i => '<button class="pill shtag" data-calshoot="' + i.id + '">' + ic('camera', 13) + ' تصوير: ' + esc(i.title) + '</button>').join('') +
      (gap ? '<span class="none">مفيش محتوى</span>' : '') + (past ? '' : '<button class="btn sm" data-addday="' + k + '" aria-label="إضافة محتوى يوم ' + fmtDay(k) + '">' + ic('plus', 14) + ' إضافة</button>') + '</div>' +
      (list.length ? '<div class="bd">' + list.map(calCard).join('') + '</div>' : '') + '</div>';
  }
  html += '</div>';
  const unsched = S.items.filter(i => !i.publish_date && !['posted'].includes(i.stage));
  if (unsched.length) html += '<h2 class="sec">بدون موعد نشر <span class="n">' + unsched.length + '</span></h2><div class="list">' + unsched.map(i => ccard(i)).join('') + '</div>';
  v.innerHTML = html;
  $('#prevW').onclick = () => { S.calStart = addDays(st, -7); renderAll(); };
  $('#nextW').onclick = () => { S.calStart = addDays(st, 7); renderAll(); };
  const tw = $('#thisW'); if (tw) tw.onclick = () => { S.calStart = weekStart(today()); renderAll(); };
  v.querySelectorAll('.calc').forEach(el => el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(el.dataset.open); } });
  v.querySelectorAll('[data-addday]').forEach(b => b.onclick = () => newItem({ publish_date: b.dataset.addday }));
  v.querySelectorAll('[data-calshoot]').forEach(b => b.onclick = () => openItem(b.dataset.calshoot));
}

/* ───────── VIEW: RESEARCH ───────── */
async function loadResearch() {
  const r = S.research; r.loading = true; renderAll();
  const { data, error } = await sb.rpc('hq_top_competitor_posts', { p_days: r.days, p_limit: 40, p_format: r.format || null, p_kind: r.kind || null });
  r.loading = false; r.rows = error ? [] : (data || []); if (error) { console.error(error); toast('تعذر تحميل الأبحاث'); }
  renderAll();
}
function viewResearch(v) {
  const r = S.research;
  if (!r.rows && !r.loading) { loadResearch(); }
  const saved = new Set(S.items.map(i => i.ref_url).filter(Boolean));
  let html = '<div class="card pad" style="margin-bottom:12px"><div style="font-weight:600">أفضل محتوى المنافسين</div><div class="muted small">مرتب حسب نسبة التفاعل، من Competitor Intel. اضغط «حفظ كفكرة» عشان يدخل خط المحتوى.</div></div>';
  html += '<div class="chips">' + [['competitor', 'البراندات'], ['creator', 'الكريتورز']].map(([k, n]) => '<button class="chip ' + (r.kind === k ? 'on' : '') + '" data-kind="' + k + '">' + n + '</button>').join('') +
    [['', 'كل الأنواع'], ['Reel', 'ريلز'], ['Carousel', 'كاروسيل'], ['Image', 'صور']].map(([k, n]) => '<button class="chip ' + (r.format === k ? 'on' : '') + '" data-fmt="' + k + '">' + n + '</button>').join('') +
    [7, 14, 30].map(d => '<button class="chip ' + (r.days === d ? 'on' : '') + '" data-days="' + d + '">' + d + ' يوم</button>').join('') + '</div>';
  html += '<div class="linkrow" style="margin:4px 0 14px"><input class="inp" id="refLink" placeholder="الصق رابط فكرة (إنستجرام / تيك توك / Adlumi)"><button class="btn pri" id="refAdd">حفظ</button></div>';
  if (r.loading || !r.rows) html += '<div class="empty">جاري التحميل…</div>';
  else if (!r.rows.length) html += '<div class="empty">مفيش بوستات في الفترة دي</div>';
  else html += '<div class="rgrid">' + r.rows.map((p, idx) => {
    const isSaved = saved.has(p.permalink);
    return '<div class="card rcard"><div class="img" data-img="' + esc(p.thumb || '') + '"><span class="fmt">' + esc(p.format || '') + '</span>' + (p.er != null ? '<span class="er">' + Number(p.er).toFixed(1) + '%</span>' : '') + '</div>' +
      '<div class="bd"><div class="u">@' + esc(p.username) + '</div><div class="cap">' + esc(p.caption || '') + '</div><div class="st"><span>' + ic('heart') + ' ' + num(p.likes) + '</span><span>' + ic('msg') + ' ' + num(p.comments) + '</span>' + (p.views ? '<span>' + ic('play') + ' ' + num(p.views) + '</span>' : '') + '</div>' +
      '<div class="row"><a class="btn sm grow" href="' + esc(safeUrl(p.permalink)) + '" target="_blank" rel="noopener">فتح</a><button class="btn sm grow ' + (isSaved ? '' : 'pri') + '" data-save="' + idx + '"' + (isSaved ? ' disabled' : '') + '>' + (isSaved ? 'محفوظ ' + ic('check') : 'حفظ كفكرة') + '</button></div></div></div>';
  }).join('') + '</div>';
  html += '<div class="row wrap" style="margin-top:16px"><a class="btn" href="#/intel">Competitor Intel كامل</a><a class="btn" href="#/ads">إعلانات Adlumi</a></div>';
  v.innerHTML = html;
  v.querySelectorAll('[data-img]').forEach(el => { const u = el.dataset.img; if (!u) return; const im = new Image(); im.onload = () => { el.style.backgroundImage = 'url("' + u.replace(/"/g, '%22') + '")'; }; im.src = u; });
  v.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { r.kind = b.dataset.kind; r.rows = null; loadResearch(); });
  v.querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => { r.format = b.dataset.fmt; r.rows = null; loadResearch(); });
  v.querySelectorAll('[data-days]').forEach(b => b.onclick = () => { r.days = +b.dataset.days; r.rows = null; loadResearch(); });
  v.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const p = r.rows[+b.dataset.save]; b.disabled = true;
    await createItem({ title: 'فكرة من @' + p.username + (p.format === 'Reel' ? ' (ريل)' : ''), type: p.format === 'Reel' ? 'reel' : p.format === 'Carousel' ? 'carousel' : 'post', ref_url: p.permalink, ref_thumb: p.thumb, ref_source: '@' + p.username, brief: p.caption ? 'الكابشن الأصلي:\n' + p.caption : null }, { open: false });
    toast('اتحفظت في «فكرة»');
  });
  $('#refAdd').onclick = async () => {
    const u = safeUrl($('#refLink').value.trim()); if (!u) return toast('الصق رابط صحيح');
    const host = new URL(u).hostname.replace('www.', '');
    previewFor(u);
    await createItem({ title: 'فكرة من ' + host, type: /tiktok/.test(host) ? 'tiktok' : 'reel', ref_url: u, ref_source: host });
  };
}

/* ───────── VIEW: PERFORMANCE ───────── */
async function loadStats() {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const [{ data: st }, { data: act }] = await Promise.all([
    sb.rpc('hq_own_stats', { p_days: 7 }),
    sb.from('hq_activity').select('item_id,actor,action,to_stage,created_at').gte('created_at', since).limit(2000)
  ]);
  S.stats = (st && st[0]) || null; S.activity = act || []; renderAll();
}
function viewStats(v) {
  if (S.stats === null && !S._statsLoading) { S._statsLoading = true; loadStats(); }
  const ws = weekStart(today()), we = addDays(ws, 6);
  const planned = S.items.filter(i => i.publish_date >= ws && i.publish_date <= we);
  const postedWeek = S.items.filter(i => i.posted_at && isoDate(new Date(i.posted_at)) >= ws);
  const late = S.items.filter(isLate);
  const review = S.items.filter(i => i.stage === 'review');
  const st = S.stats;
  let html = '';
  html += '<h2 class="sec" style="margin-top:4px">هذا الأسبوع (من السبت)</h2><div class="kpis">' +
    kpi(postedWeek.length + ' / ' + planned.length, 'منشور / مخطط') + kpi(review.length, 'بانتظار موافقة') + kpi(late.length, 'متأخر', late.length ? 'var(--bad)' : '') +
    kpi(S.items.filter(i => i.stage === 'idea').length, 'أفكار في البنك') + '</div>';
  html += '<h2 class="sec">إنستجرام @muhra.egy — آخر 7 أيام</h2>';
  html += st ? '<div class="kpis">' + kpi(st.posts + ' (' + st.reels + ' ريل)', 'بوستات') + kpi(num(st.views), 'مشاهدات') + kpi(num(st.reach), 'وصول') + kpi(num(st.saved) + ' / ' + num(st.shares), 'حفظ / مشاركة') + kpi(num(st.followers), 'متابعين') + '</div>' : '<div class="empty">جاري التحميل…</div>';
  // per person
  const rows = S.team.map(m => {
    const own = S.items.filter(i => i.owner === m.id);
    const done = S.activity.filter(a => a.actor === m.id && a.action === 'stage').length;
    const finished = own.filter(i => i.posted_at && isoDate(new Date(i.posted_at)) >= ws).length + own.filter(i => i.approved_at && isoDate(new Date(i.approved_at)) >= ws && i.stage !== 'posted').length;
    const tOwn = S.tasks.filter(t => assigneesOf(t).includes(m.id));
    return { m, open: own.filter(i => !DONE_STAGES.includes(i.stage)).length + tOwn.filter(t => t.status !== 'Done').length, late: own.filter(isLate).length + tOwn.filter(t => t.status !== 'Done' && t.deadline && new Date(t.deadline) < new Date()).length, moves: done, finished: finished + tOwn.filter(t => t.status === 'Done' && t.created_at && isoDate(new Date(t.created_at)) >= ws).length };
  });
  html += '<h2 class="sec">الفريق هذا الأسبوع</h2><div class="card" style="overflow-x:auto"><table class="tb"><tr><th>الشخص</th><th>مفتوح</th><th>متأخر</th><th>خلص/اعتمد</th><th>تحديثات</th></tr>' +
    rows.map(r => '<tr><td><div class="row">' + av(r.m.id) + esc(firstName(r.m.id)) + '</div></td><td class="num">' + r.open + '</td><td class="num" style="' + (r.late ? 'color:var(--bad)' : '') + '">' + r.late + '</td><td class="num">' + r.finished + '</td><td class="num">' + r.moves + '</td></tr>').join('') + '</table></div>';
  // tasks this week
  const tDone = S.tasks.filter(t => t.status === 'Done').length, tOpen = S.tasks.filter(t => t.status !== 'Done').length;
  const tLate = S.tasks.filter(t => t.status !== 'Done' && t.deadline && new Date(t.deadline) < new Date()).length;
  html += '<h2 class="sec">المهام</h2><div class="kpis">' + kpi(tOpen, 'مفتوحة') + kpi(tLate, 'متأخرة', tLate ? 'var(--bad)' : '') + kpi(tDone, 'خلصت') + kpi(S.briefs.filter(b => dayDiff(String(b.created_at).slice(0, 10)) >= -7).length, 'بريفات الأسبوع') + '</div>';
  v.innerHTML = html;
}
const kpi = (val, label, color) => '<div class="card kpi"><div class="v" style="' + (color ? 'color:' + color : '') + '">' + esc(val) + '</div><div class="l">' + esc(label) + '</div></div>';

/* ───────── CREATE ───────── */
async function createItem(fields, opts = { open: true }) {
  const row = Object.assign({ title: 'محتوى جديد', type: 'reel', stage: 'idea', owner: S.me.id, created_by: S.me.id, platforms: ['instagram'] }, fields);
  const { data, error } = await sb.from('hq_content').insert(row).select().single();
  if (error) { toast('تعذر الإنشاء'); console.error(error); return null; }
  S.items.unshift(data);
  logAct(data.id, 'created', null, data.stage);
  if (data.owner && data.owner !== S.me.id) push([data.owner], '📌 محتوى جديد عليك', data.title);
  renderAll();
  if (opts.open !== false) openItem(data.id, true);
  return data;
}
function newItem(pre = {}) {
  const root = $('#sheetRoot');
  root.innerHTML = '<div class="overlay" id="ov"><div class="sheet"><div class="sh"><b class="grow">محتوى جديد</b><button class="btn ghost sm" id="x">' + ic('x') + '</button></div><div class="sb">' +
    '<label class="lb">العنوان</label><input class="inp" id="nTitle" value="' + esc(pre.title || '') + '" placeholder="مثال: ريل تنسيق فستان السهرة البيج" autofocus>' +
    '<label class="lb">المنتجات (من Shopify)</label><div id="nProds" class="plinks"></div><button class="btn sm" id="nProdBtn" type="button" style="margin-top:6px">+ اختار منتج</button>' +
    '<label class="lb">النوع</label><div class="toggles" id="nType">' + Object.entries(TYPES).map(([k, n], i) => '<button class="tg ' + ((pre.type || 'reel') === k ? 'on' : '') + '" data-v="' + k + '">' + typeIc(k) + ' ' + n + '</button>').join('') + '</div>' +
    '<div class="g2"><div><label class="lb">المسؤول</label><select class="inp" id="nOwner">' + S.team.map(m => '<option value="' + m.id + '"' + (m.id === S.me.id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select></div>' +
    '<div><label class="lb">الخطوة</label><div class="inp roinp">١ · الفكرة</div></div>' +
    '<div><label class="lb">تسليم الفكرة قبل</label><input type="date" class="inp" id="nDue"></div><div><label class="lb">موعد النشر المستهدف</label><input type="date" class="inp" id="nPub" value="' + esc(pre.publish_date || '') + '"></div></div>' +
    '<label class="lb">الهدف (اختياري دلوقتي، لازم قبل قفل الفكرة)</label><textarea class="inp" id="nGoal" placeholder="المحتوى ده عشان إيه؟ ومين الجمهور؟"></textarea>' +
    (S.studio && S.studio.ok ? '<label class="boolrow"><input type="checkbox" id="nPriv"' + (pre.private ? ' checked' : '') + '><span><b>خاص: استوديو مها</b><span class="muted small">بيشوفه أعضاء الاستوديو بس، ومن غير وش</span></span></label>' : '') +
    '</div><div class="sf"><button class="btn pri" id="nSave">إنشاء</button></div></div></div>';
  let type = pre.type || 'reel', prodIds = [...(pre.product_ids || [])];
  const drawProds = () => { $('#nProds').innerHTML = prodIds.map(id => { const p = prod(id); return p ? '<div class="plink"><span class="pth" style="background-image:url(\'' + esc(shopImg(p.image, 160) || '') + '\')"></span><span class="grow plt"><b dir="auto">' + esc(p.title) + '</b><span class="muted small">' + esc(prodPrice(p)) + '</span></span></div>' : ''; }).join(''); };
  drawProds();
  $('#nProdBtn').onclick = async () => { const ids = await pickProducts(prodIds, 'المحتوى ده عن أي منتج؟'); if (ids === null) return; prodIds = ids; drawProds(); const t = $('#nTitle'); if (t && !t.value.trim() && ids[0] && prod(ids[0])) t.value = prod(ids[0]).title; };
  root.querySelectorAll('#nType .tg').forEach(b => b.onclick = () => { type = b.dataset.v; root.querySelectorAll('#nType .tg').forEach(x => x.classList.toggle('on', x === b)); });
  const close = () => root.innerHTML = '';
  $('#x').onclick = close; $('#ov').onclick = e => { if (e.target.id === 'ov') close(); };
  $('#nSave').onclick = async () => {
    const title = $('#nTitle').value.trim(); if (!title) { $('#nTitle').focus(); return toast('اكتب عنوان'); }
    $('#nSave').disabled = true;
    const f = { title, type, owner: $('#nOwner').value, due_date: $('#nDue').value || null, publish_date: $('#nPub').value || null, goal: $('#nGoal').value.trim() || null, product_ids: prodIds };
    if ($('#nPriv') && $('#nPriv').checked) Object.assign(f, { private: true, faceless: true, platforms: ['instagram', 'tiktok'] });
    if (prodIds.length && prod(prodIds[0])) f.product = prod(prodIds[0]).title;
    if (type === 'tiktok') f.platforms = ['tiktok'];
    close(); const made = await createItem(f, { open: false }); if (made) { toast('اتعمل في «الفكرة»'); openItem(made.id); }
  };
  setTimeout(() => $('#nTitle') && $('#nTitle').focus(), 80);
}

/* ───────── ITEM SHEET HELPERS (the sheet itself is in pipeline.js) ───────── */
function fileTile(f, i) {
  const u = safeUrl(f.url), img = /\.(jpe?g|png|webp|gif)$/i.test(f.name || u.split('?')[0]), vid = /\.(mp4|mov|webm|m4v)$/i.test(f.name || u);
  return '<a class="file" href="' + esc(u) + '" target="_blank" rel="noopener" style="' + (img ? 'background-image:url(\'' + esc(u) + '\')' : '') + '">' + (img ? '' : (vid ? ic('film') + '<br>' : ic('file') + '<br>') + esc((f.name || '').slice(0, 22))) + '<button class="x" data-rmfile="' + i + '">×</button></a>';
}
async function uploadFiles(it, files) {
  if (!files.length) return;
  const big = files.find(f => f.size > 50 * 1024 * 1024);
  if (big) return toast('الملف «' + big.name + '» أكبر من 50MB — اضغطه أو حط رابط Drive', 4000);
  toast('جاري الرفع…', 1500);
  const out = [...(it.files || [])];
  for (const f of files) {
    const clean = f.name.replace(/[^\w.\-]+/g, '_').slice(-60);
    const path = 'hq/' + it.id + '/' + Date.now() + '_' + clean;
    const { error } = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false });
    if (error) { toast('فشل رفع ' + f.name); console.error(error); continue; }
    const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
    out.push({ name: f.name, url: data.publicUrl, by: S.me.id, at: new Date().toISOString() });
  }
  await updateItem(it.id, { files: out }, true); logAct(it.id, 'files', null, null, files.length + ' ملف');
  toast('تم الرفع'); renderSheet(it); loadThread(it.id); renderAllBg();
}
async function loadThread(id) {
  const [{ data: cs }, { data: acts }] = await Promise.all([
    sb.from('hq_comments').select('*').eq('item_id', id).order('created_at'),
    sb.from('hq_activity').select('*').eq('item_id', id).order('created_at', { ascending: false }).limit(30)
  ]);
  if (S.openId !== id) return;
  const th = $('#thread'); if (th) th.innerHTML = (cs || []).length ? cs.map(c => '<div class="cmt">' + av(c.author) + '<div class="bub"><div class="row"><span class="who">' + esc(firstName(c.author)) + '</span><span class="tm">' + fmtTime(c.created_at) + '</span></div><p dir="auto">' + esc(c.text) + '</p></div></div>').join('') : '<div class="muted small">لا توجد تعليقات بعد</div>';
  const ac = $('#acts'); if (ac) ac.innerHTML = (acts || []).map(a => '<div class="act">' + fmtTime(a.created_at) + ' · <b>' + esc(firstName(a.actor)) + '</b> ' + actText(a) + '</div>').join('') || '<div class="muted">—</div>';
}
function actText(a) {
  if (a.action === 'created') return 'أنشأ المحتوى';
  if (a.action === 'stage') return 'نقله إلى ' + (SUBSTATE[a.to_stage] || (SM[a.to_stage] ? SM[a.to_stage].n : a.to_stage));
  if (a.action === 'changes') return 'طلب تعديلات على المونتاج: ' + esc(a.note || '');
  if (a.action === 'owner') return 'غيّر المسؤول إلى ' + esc(a.note || '');
  if (a.action === 'files') return 'رفع ' + esc(a.note || 'ملفات');
  if (a.action === 'archived') return 'أرشفه';
  if (a.action === 'gate') return ic('lock', 13) + ' قفل «' + stepName(a.note || stepOf(a.from_stage)) + '»' + (a.to_stage && a.to_stage !== 'posted' ? ' → ' + stepName(stepOf(a.to_stage)) : '');
  if (a.action === 'revise') { const [f, ...r] = String(a.note || '').split(' — '); return ic('edit', 13) + ' عدّل خطوة مقفولة (' + esc(f.split(',').map(k => reqLabel(k) || k).join('، ')) + '): ' + esc(r.join(' — ')); }
  if (a.action === 'shoot') return ic('camera') + esc(a.note || 'من خطة تصوير');
  if (a.action === 'needs_shoot') return ic('camera') + esc(a.note || 'الفوتيج مش كفاية');
  if (a.action === 'publish') return ic('folder') + esc(a.note || 'تحديث من طابور النشر');
  return esc(a.action);
}
async function sendComment(it) {
  const ta = $('#cText'), text = ta.value.trim(); if (!text) return;
  $('#cSend').disabled = true;
  const { error } = await sb.from('hq_comments').insert({ item_id: it.id, author: S.me.id, text });
  $('#cSend').disabled = false;
  if (error) return toast('لم يتم الإرسال');
  ta.value = '';
  // people named with @ get their own «ذكرك» notification; the card's team gets the comment
  const mentioned = mentionsIn(text).filter(id => id !== S.me.id);
  if (mentioned.length) push(mentioned, '📣 ' + firstName(S.me.id) + ' ذكرك في «' + it.title + '»', text.slice(0, 160));
  push([it.owner, ...(it.helpers || [])].filter(id => !mentioned.includes(id)), '💬 ' + firstName(S.me.id) + ' على «' + it.title + '»', text.slice(0, 120));
  loadThread(it.id);
}
function refreshSheetLive() {
  const it = S.items.find(x => x.id === S.openId); if (!it || document.querySelector('.overlay.stack')) return;
  const ae = document.activeElement;
  if (ae && $('#sheetRoot').contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) return; // never clobber typing
  const scroller = $('#sheetRoot .sb'), top = scroller ? scroller.scrollTop : 0;
  renderSheet(it); loadThread(it.id);
  const sc = $('#sheetRoot .sb'); if (sc) sc.scrollTop = top;
}
function renderAllBg() { const id = S.openId; S.openId = null; renderAll(); S.openId = id; }


/* ───────── LINKS: content ↔ tasks / briefs / ads ───────── */
function linkedTasksBlock(it) {
  const ts = S.tasks.filter(t => t.content_id === it.id);
  const src = [];
  if (it.brief_id) { const b = S.briefs.find(x => x.id === it.brief_id); if (b) src.push('<a class="chip-link" href="#/briefs/' + b.id + '">من بريف ' + esc(firstName(b.created_by)) + ' · ' + fmtShort(b.created_at) + '</a>'); }
  if (it.ad_id) src.push('<button class="chip-link" data-openad="' + it.ad_id + '">من إعلان Adlumi</button>');
  return '<div class="sectitle">مهام مرتبطة <span class="muted small">' + ts.length + '</span></div>' +
    (src.length ? '<div class="row wrap" style="margin-bottom:8px">' + src.join('') + '</div>' : '') +
    (ts.length ? '<div class="list">' + ts.map(t => taskCard(t, { compact: true })).join('') + '</div>' : '') +
    (isAdmin() ? '<button class="btn sm" data-linktask="' + it.id + '" style="margin-top:8px">+ مهمة مرتبطة بالمحتوى ده</button>' : '');
}
document.addEventListener('click', e => {
  const lt = e.target.closest('[data-linktask]'); if (lt) { const it = S.items.find(x => x.id === lt.dataset.linktask); newTask({ content_id: lt.dataset.linktask, title: it ? it.title : '' }); return; }
  const ad = e.target.closest('[data-openad]'); if (ad) { openAd(ad.dataset.openad); return; }
  const tk = e.target.closest('#sheetRoot [data-task]'); if (tk && !e.target.closest('button:not([data-task]),a')) { openTask(tk.dataset.task); }
});
VIEWS.home = viewHome; VIEWS.calendar = viewCal; VIEWS.ideas = viewResearch; VIEWS.stats = viewStats;
