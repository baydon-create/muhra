/* ───────── MAHA STUDIO (استوديو مها) ─────────
   The founder's faceless content: private to the studio members (Mohamed + Maha), enforced by the database.
   One post = one Reel with its script (Maha's voice), a faceless shot list, raw clips, the edit and the published link.
   مخطط → تصوير → مونتاج → مراجعة → جاهز → منشور
   - The no-face rule: every shot carries «مفيش وش»; nothing moves to editing until every shot has it (the database blocks it too).
   - A post can be shared with the team one post at a time (for editing or help). People outside the studio see only
     shared posts and can only change the edit link, the editor note, and send the edit for review.
   - «ابعت لبورد المحتوى» makes a normal content card for the team's pipeline.
   - The idea bank (competitors, our ideas, ideas found while shooting, brand-story chapters) stays private.
   The guide tab is the playbook: rules, framings, home kit, iPhone settings, corners, checklists. */

const STU_STAGES = [
  { k: 'planned', n: 'مخطط', c: 'script' },
  { k: 'shooting', n: 'تصوير', c: 'shoot' },
  { k: 'editing', n: 'مونتاج', c: 'edit' },
  { k: 'review', n: 'مراجعة', c: 'review' },
  { k: 'ready', n: 'جاهز للنشر', c: 'approved' },
  { k: 'posted', n: 'منشور', c: 'posted' }
];
const STI = Object.fromEntries(STU_STAGES.map((s, i) => [s.k, i]));
const STM = Object.fromEntries(STU_STAGES.map(s => [s.k, s]));
// Weekly rhythm: weeks start Saturday; styling on Sunday, brand story on Tuesday, behind Muhra on Thursday.
const STU_PILLARS = {
  styling: { n: 'تنسيقات', d: 1, c: 'shoot', hint: 'قطعة من مهرة بأكتر من طريقة' },
  story: { n: 'حكاية البراند', d: 3, c: 'script', hint: 'فصل من الحكاية بصوت مها' },
  behind: { n: 'كواليس مهرة', d: 5, c: 'edit', hint: 'أوردرات، خامات، يوم صاحبة البراند' }
};
const STU_PILLAR_TO_CONTENT = { styling: 'تنسيقات', story: 'براند', behind: 'كواليس' };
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
const IDEA_SRC = { competitor: 'من المنافسين', custom: 'أفكارنا', shoot: 'لقيناها في التصوير', story: 'حكاية البراند' };
const IDEA_ST = { new: 'جديدة', planned: 'متخططة', posted: 'اتنشرت', dropped: 'اتلغت' };
const STU_TABS = [['week', 'الأسبوع'], ['posts', 'كل البوستات'], ['ideas', 'بنك الأفكار'], ['guide', 'الدليل']];

S.studio = { ok: false, posts: [], ideas: [], members: [], tab: lsGet('hq.stuTab', 'week'), week: null, src: '', loaded: false };
S.openStudioId = null; S.stuTab = {};

/* ───────── DATA ───────── */
async function loadStudio() {
  const st = S.studio;
  const [{ data: ok }, { data: posts, error }] = await Promise.all([
    sb.rpc('hq_studio_ok'),
    sb.from('hq_studio_posts').select('*').neq('stage', 'archived').order('post_date', { ascending: true, nullsFirst: false }).limit(500)
  ]);
  if (error) { console.error(error); return; }
  st.ok = !!ok; st.posts = posts || []; st.loaded = true;
  if (st.ok) {
    const [{ data: ideas }, { data: mem }] = await Promise.all([
      sb.from('hq_studio_ideas').select('*').order('created_at', { ascending: false }).limit(1000),
      sb.from('hq_studio_members').select('member_id')
    ]);
    st.ideas = ideas || []; st.members = (mem || []).map(m => m.member_id);
  } else { st.ideas = []; st.members = []; }
  studioSubscribe();
}
const studioVisible = () => S.studio.ok || S.studio.posts.length > 0;
const stuById = id => S.studio.posts.find(p => p.id === id);
const stuOthers = () => S.studio.members.filter(id => id !== S.me.id);
function studioBadge() {
  const st = S.studio, me = S.me.id;
  if (st.ok) return st.posts.filter(p => p.stage === 'review').length;
  return st.posts.filter(p => p.editor === me && p.stage === 'editing').length;
}
function studioSubscribe() {
  if (S._stuSub) return; S._stuSub = true;
  const reload = () => debounce('stu', async () => {
    await loadStudio();
    if (S.openStudioId) {
      const a = document.activeElement, typing = a && a.closest && a.closest('#sheetRoot') && a.matches('input,textarea,select');
      const p = stuById(S.openStudioId);
      if (!p) closeStudioPost(); else if (!typing) renderStudioPost(p);
    }
    renderAllBgStudio();
  }, 600);
  sb.channel('studio-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hq_studio_posts' }, reload)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'hq_studio_ideas' }, reload)
    .subscribe();
}
function renderAllBgStudio() { const id = S.openStudioId; S.openStudioId = null; renderAll(); S.openStudioId = id; }

async function stuUpdate(p, patch, quiet) {
  const prev = Object.fromEntries(Object.keys(patch).map(k => [k, p[k]]));
  Object.assign(p, patch);
  const { data, error } = await sb.from('hq_studio_posts').update(patch).eq('id', p.id).select().single();
  if (error) {
    Object.assign(p, prev);
    toast(/face_check/.test(error.message) ? 'لازم كل لقطة يتأكد إن مفيش فيها وش الأول' : /studio_private/.test(error.message) ? 'البوست ده خاص' : 'لم يتم الحفظ — حاول مرة أخرى', 2800);
    console.error(error); return false;
  }
  Object.assign(p, data);
  if (!quiet) toast('تم الحفظ', 1100);
  return true;
}
async function ideaUpdate(x, patch) {
  Object.assign(x, patch);
  const { error } = await sb.from('hq_studio_ideas').update(patch).eq('id', x.id);
  if (error) { console.error(error); toast('لم يتم الحفظ'); return false; }
  return true;
}
const faceMissing = p => (p.shots || []).filter(x => !x.no_face).length;

/* ───────── SMALL PIECES ───────── */
const stuTag = k => { const s = STM[k] || STU_STAGES[0]; return '<span class="stage-tag" style="--c:var(--s-' + s.c + ')">' + s.n + '</span>'; };
const pillarPill = k => STU_PILLARS[k] ? '<span class="pill stu-pl" style="--c:var(--s-' + STU_PILLARS[k].c + ')">' + STU_PILLARS[k].n + '</span>' : '';
const privPill = () => '<span class="pill stu-priv">' + ic('key', 13) + ' خاص</span>';
const sharedPill = () => '<span class="pill info">' + ic('team', 13) + ' متشارك مع الفريق</span>';
function stuDate(p) {
  if (!p.post_date) return '';
  const d = dayDiff(p.post_date), done = p.stage === 'posted';
  const cls = done ? '' : d < 0 ? 'late' : d <= 1 ? 'soon' : 'info';
  return '<span class="pill ' + cls + '">' + ic('cal') + ' ' + (done ? fmtShort(p.post_date) : d === 0 ? 'النشر النهارده' : d === 1 ? 'النشر بكرة' : d < 0 ? 'فات ' + fmtShort(p.post_date) : fmtDay(p.post_date)) + '</span>';
}
function stuCard(p) {
  const shots = p.shots || [], miss = faceMissing(p), done = shots.filter(x => x.done).length;
  const prog = p.stage === 'shooting' && shots.length ? '<div class="shprog"><span class="muted small">' + done + ' من ' + shots.length + ' لقطة اتصورت</span><div class="prog"><i style="width:' + Math.round(done / shots.length * 100) + '%"></i></div></div>' : '';
  return '<div class="card ccard compact stucard" data-stu="' + p.id + '" tabindex="0"><div class="grow"><div class="t" dir="auto">' + esc(p.title) + '</div>' +
    '<div class="meta">' + stuTag(p.stage) + pillarPill(p.pillar) + stuDate(p) +
    (p.shared ? sharedPill() : '') +
    (STI[p.stage] <= STI.shooting && shots.length && miss ? '<span class="pill soon" title="لقطات لسه محتاجة تأكيد إن مفيش وش">' + ic('eye', 13) + ' ' + miss + '</span>' : '') +
    (p.editor_note && p.stage === 'editing' ? '<span class="pill late">تعديلات</span>' : '') +
    '</div>' + prog + '</div>' + (p.editor ? av(p.editor) : '') + '</div>';
}
const bindStuCards = root => $$('[data-stu]', root).forEach(el => { el.onclick = e => { if (e.target.closest('button,a,input,select')) return; openStudioPost(el.dataset.stu); }; el.onkeydown = e => { if (e.key === 'Enter') openStudioPost(el.dataset.stu); }; });

/* ───────── PAGE ───────── */
function viewStudio(v) {
  const st = S.studio;
  if (!st.loaded) { v.innerHTML = '<div class="skel-card card"><span class="skel" style="width:50%"></span><span class="skel" style="width:30%"></span></div>'; return; }
  if (!st.ok) return viewStudioShared(v);
  const tab = STU_TABS.some(([k]) => k === st.tab) ? st.tab : 'week';
  const head = '<div class="stu-head"><div class="row" style="gap:8px;flex-wrap:wrap">' + privPill() +
    '<span class="muted small">بيشوفه بس: ' + st.members.map(id => av(id, false, true) + ' ' + esc(firstName(id))).join('، ') + '</span></div>' +
    '<button class="btn ghost sm" id="stuMem">' + ic('team', 15) + ' مين يشوف الاستوديو</button></div>' +
    '<div class="seg stu-tabs" role="tablist">' + STU_TABS.map(([k, n]) => '<button class="' + (k === tab ? 'on' : '') + '" data-stutab="' + k + '" role="tab" aria-selected="' + (k === tab) + '">' + n +
      (k === 'ideas' && st.ideas.filter(x => x.status === 'new').length ? ' <span class="c">' + st.ideas.filter(x => x.status === 'new').length + '</span>' : '') + '</button>').join('') + '</div>';
  v.innerHTML = head + '<div id="stuBody">' + (tab === 'week' ? stuWeekHtml() : tab === 'posts' ? stuPostsHtml() : tab === 'ideas' ? stuIdeasHtml() : stuGuideHtml()) + '</div>';
  $$('[data-stutab]', v).forEach(b => b.onclick = () => { st.tab = b.dataset.stutab; lsS('hq.stuTab', st.tab); renderAll(); });
  $('#stuMem').onclick = () => studioMembers();
  bindStuCards(v);
  if (tab === 'week') bindStuWeek(v);
  const np2 = $('#stuNewPost2'); if (np2) np2.onclick = () => newStudioPost({});
  if (tab === 'ideas') bindStuIdeas(v);
}

/* People outside the studio see only the posts shared with the team */
function viewStudioShared(v) {
  const posts = S.studio.posts;
  v.innerHTML = '<div class="alert ok" style="margin:0 0 12px">' + ic('team', 15) + ' بوستات من استوديو مها اتشاركت مع الفريق عشان المونتاج أو المساعدة.</div>' +
    (posts.length ? '<div class="list">' + posts.map(stuCard).join('') + '</div>' : '<div class="empty">مفيش بوستات متشاركة دلوقتي</div>');
  bindStuCards(v);
}

/* Week: the 3 slots (Sun / Tue / Thu), the other posts of the week, and every shot still to film, by corner */
function stuWeekHtml() {
  const st = S.studio, ws = st.week || weekStart(today()), we = addDays(ws, 6);
  st.week = ws;
  const inWeek = st.posts.filter(p => p.post_date && p.post_date >= ws && p.post_date <= we);
  const slots = Object.entries(STU_PILLARS).map(([k, pl]) => {
    const day = addDays(ws, pl.d), here = inWeek.filter(p => p.post_date === day);
    return '<section class="stu-slot" style="--c:var(--s-' + pl.c + ')"><div class="stu-slot-h"><b>' + fmtDay(day) + '</b><span class="muted small">' + pl.n + '</span></div>' +
      (here.length ? here.map(stuCard).join('') : '<button class="stu-empty" data-slot="' + k + '" data-day="' + day + '">+ ' + pl.hint + '<span class="muted small">اختار من بنك الأفكار</span></button>') + '</section>';
  }).join('');
  const slotDays = Object.values(STU_PILLARS).map(pl => addDays(ws, pl.d));
  const extra = inWeek.filter(p => !slotDays.includes(p.post_date));
  // shots to film this week (and anything late), grouped by home corner
  const todo = st.posts.filter(p => p.post_date && p.post_date <= we && STI[p.stage] <= STI.shooting && p.stage !== 'posted')
    .flatMap(p => (p.shots || []).filter(x => !x.done).map(x => ({ p, x })));
  const byCorner = {};
  todo.forEach(t => (byCorner[t.x.corner || '-'] = byCorner[t.x.corner || '-'] || []).push(t));
  const newIdeas = st.ideas.filter(x => x.status === 'new').length;
  return '<div class="stu-weeknav"><button class="btn ghost sm" data-wk="-7" aria-label="الأسبوع اللي فات">→</button><b>أسبوع ' + fmtShort(ws) + ' – ' + fmtShort(we) + '</b><button class="btn ghost sm" data-wk="7" aria-label="الأسبوع الجاي">←</button>' +
    (ws !== weekStart(today()) ? '<button class="btn ghost sm" data-wk="0">النهارده</button>' : '') + '<span class="grow"></span>' +
    '<button class="btn sm" id="stuNewPost">+ بوست</button></div>' +
    '<div class="stu-slots">' + slots + '</div>' +
    (extra.length ? '<h2 class="sec">بوستات تانية الأسبوع ده <span class="n">' + extra.length + '</span></h2><div class="list">' + extra.map(stuCard).join('') + '</div>' : '') +
    '<h2 class="sec">لقطات لسه هتتصور <span class="n">' + todo.length + '</span></h2>' +
    (todo.length ? '<div class="muted small" style="margin:-4px 0 10px">مجمعة حسب ركن البيت، عشان مها تصور كل اللي في الركن مرة واحدة.</div>' +
      Object.entries(byCorner).sort().map(([c, list]) => '<section class="shgrp"><div class="shgrp-h"><span class="stu-corner">' + esc(c) + '</span><div class="grow"><b>' + esc(CORNERS[c] ? CORNERS[c].n : 'من غير ركن') + '</b><span class="muted small">' + (CORNERS[c] ? esc(CORNERS[c].light) : '') + '</span></div></div><div class="shots">' +
        list.map(({ p, x }) => '<div class="shot mini"><button class="chk" data-wdone="' + p.id + '|' + esc(x.id) + '" aria-label="اتصورت">' + ic('check', 14) + '</button><div class="grow"><b class="shot-tt" dir="auto">' + esc(x.title || 'لقطة') + '</b>' +
          '<div class="shot-meta">' + (x.framing && FRM[x.framing] ? '<span class="pill">' + x.framing + ' · ' + esc(FRM[x.framing].n) + '</span>' : '') + (x.no_face ? '<span class="pill okp">' + ic('check', 12) + ' مفيش وش</span>' : '<span class="pill soon">' + ic('eye', 12) + ' اتأكدي من الوش</span>') +
          '<button class="linkbtn" data-stuopen="' + p.id + '">' + esc(p.title) + '</button></div></div></div>').join('') + '</div></section>').join('')
      : '<div class="empty">مفيش لقطات مستنية تصوير</div>') +
    (newIdeas ? '<div class="alert warn" style="margin-top:14px">' + ic('bulb', 15) + ' في ' + newIdeas + ' فكرة جديدة في بنك الأفكار. يوم السبت اختاروا ٣ للأسبوع.</div>' : '');
}
function bindStuWeek(v) {
  const st = S.studio;
  $$('[data-wk]', v).forEach(b => b.onclick = () => { const n = +b.dataset.wk; st.week = n ? addDays(st.week, n) : weekStart(today()); renderAll(); });
  $$('[data-slot]', v).forEach(b => b.onclick = () => pickIdeaForSlot(b.dataset.slot, b.dataset.day));
  $$('[data-stuopen]', v).forEach(b => b.onclick = () => openStudioPost(b.dataset.stuopen));
  $$('[data-wdone]', v).forEach(b => b.onclick = async () => {
    const [pid, sid] = b.dataset.wdone.split('|'), p = stuById(pid); if (!p) return;
    const shots = (p.shots || []).map(x => x.id === sid ? { ...x, done: true } : x);
    b.disabled = true;
    if (await stuUpdate(p, { shots, ...(p.stage === 'planned' ? { stage: 'shooting' } : {}) }, true)) { toast('اتصورت', 900); renderAll(); } else b.disabled = false;
  });
  const np = $('#stuNewPost'); if (np) np.onclick = () => newStudioPost({});
}

function stuPostsHtml() {
  const st = S.studio, wide = window.innerWidth >= 1000;
  const active = st.posts.filter(p => p.stage !== 'posted'), posted = st.posts.filter(p => p.stage === 'posted').reverse();
  let h = '<div class="row" style="margin-bottom:10px"><span class="grow"></span><button class="btn sm" id="stuNewPost2">+ بوست</button></div>';
  if (!st.posts.length) return h + '<div class="empty">مفيش بوستات لسه</div>';
  const cols = STU_STAGES.filter(s => s.k !== 'posted');
  if (wide) h += '<div class="kanban fit">' + cols.map(s => { const col = active.filter(p => p.stage === s.k); return '<section class="kcol" style="--c:var(--s-' + s.c + ')"><h3><span>' + s.n + '</span><span class="kn">' + col.length + '</span></h3><div class="kbody">' + (col.map(stuCard).join('') || '<div class="kempty">لا يوجد</div>') + '</div></section>'; }).join('') + '</div>';
  else h += cols.map(s => { const col = active.filter(p => p.stage === s.k); return col.length ? '<h2 class="sec">' + stuTag(s.k) + '<span class="n">' + col.length + '</span></h2><div class="list">' + col.map(stuCard).join('') + '</div>' : ''; }).join('');
  if (posted.length) h += '<h2 class="sec">منشور <span class="n">' + posted.length + '</span></h2><div class="list">' + posted.slice(0, 30).map(stuCard).join('') + '</div>';
  return h;
}

/* ───────── IDEA BANK ───────── */
function stuIdeasHtml() {
  const st = S.studio, src = st.src;
  let list = st.ideas.filter(x => !src || x.source === src);
  if (src === 'story') list = list.slice().sort((a, b) => (a.ord || 99) - (b.ord || 99));
  else list = list.slice().sort((a, b) => (a.status === 'new' ? 0 : 1) - (b.status === 'new' ? 0 : 1));
  const cnt = k => st.ideas.filter(x => x.source === k).length;
  return '<div class="muted small" style="margin:0 0 10px">كل الأفكار في مكان واحد: من بوستات المنافسين، أفكارنا، واللي مها لاحظته وهي بتصور. منافس؟ حطي الرابط واكتبي هنعملها إزاي بطريقتنا ومن غير وش، من غير ما ننسخ.</div>' +
    '<div class="toggles" style="margin-bottom:10px"><button class="tg' + (!src ? ' on' : '') + '" data-src="">الكل <small>' + st.ideas.length + '</small></button>' +
    Object.entries(IDEA_SRC).map(([k, n]) => '<button class="tg' + (src === k ? ' on' : '') + '" data-src="' + k + '">' + n + ' <small>' + cnt(k) + '</small></button>').join('') + '</div>' +
    '<div class="card pad stu-addidea"><div class="g2"><input class="inp" id="iaT" dir="auto" placeholder="الفكرة باختصار"><input class="inp" id="iaU" dir="ltr" placeholder="رابط (ريل منافس، تيك توك…)"></div>' +
    '<div class="stu-ia-row"><select class="mini" id="iaS">' + Object.entries(IDEA_SRC).map(([k, n]) => '<option value="' + k + '"' + ((src || 'custom') === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
    '<select class="mini" id="iaP"><option value="">العمود: —</option>' + Object.entries(STU_PILLARS).map(([k, p]) => '<option value="' + k + '">' + p.n + '</option>').join('') + '</select>' +
    '<input class="inp" id="iaF" dir="auto" placeholder="الكادر (F1, F6)" style="max-width:130px">' +
    '<input class="inp grow" id="iaN" dir="auto" placeholder="هنعملها إزاي بطريقتنا؟"><button class="btn pri" id="iaAdd">إضافة</button></div></div>' +
    (list.length ? '<div class="list" style="margin-top:12px">' + list.map(x => {
      const p = x.post_id && stuById(x.post_id), u = safeUrl(x.url);
      return '<div class="card lrow rich stu-idea' + (x.status === 'dropped' ? ' is-dropped' : '') + '"><div class="grow"><b dir="auto">' + esc(x.title) + '</b>' +
        '<div class="shot-meta"><span class="pill">' + esc(IDEA_SRC[x.source] || '') + '</span>' + pillarPill(x.pillar) + (x.framing ? '<span class="pill" dir="ltr">' + esc(x.framing) + '</span>' : '') + '</div>' +
        (x.note ? '<div class="muted small" dir="auto">' + esc(x.note) + '</div>' : '') +
        (u ? (typeof isSocialLink === 'function' && isSocialLink(u) ? linkCard(u, { compact: true }) : '<a class="small" href="' + esc(u) + '" target="_blank" rel="noopener" dir="ltr">' + ic('link', 13) + ' ' + esc(u.replace(/^https?:\/\//, '').slice(0, 50)) + '</a>') : '') +
        (p ? '<button class="linkbtn" data-stuopen="' + p.id + '">' + ic('board', 14) + ' ' + esc(p.title) + ' · ' + STM[p.stage].n + '</button>' : '') + '</div>' +
        '<div class="stu-idea-act"><select class="mini" data-ist="' + x.id + '">' + Object.entries(IDEA_ST).map(([k, n]) => '<option value="' + k + '"' + (x.status === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
        (p ? '' : '<button class="btn sm" data-i2p="' + x.id + '">→ بوست</button>') +
        '<button class="xbtn" data-irm="' + x.id + '" aria-label="حذف">' + ic('x', 14) + '</button></div></div>';
    }).join('') + '</div>' : '<div class="empty" style="margin-top:12px">مفيش أفكار هنا لسه</div>');
}
function bindStuIdeas(v) {
  const st = S.studio;
  $$('[data-src]', v).forEach(b => b.onclick = () => { st.src = b.dataset.src; renderAll(); });
  $$('[data-stuopen]', v).forEach(b => b.onclick = () => openStudioPost(b.dataset.stuopen));
  const add = async () => {
    const t = $('#iaT').value.trim(), u = $('#iaU').value.trim();
    if (!t) return $('#iaT').focus();
    if (u && !safeUrl(u)) return toast('الرابط مش صحيح');
    $('#iaAdd').disabled = true;
    const row = { title: t, url: safeUrl(u) || null, source: $('#iaS').value, pillar: $('#iaP').value || null, framing: $('#iaF').value.trim() || null, note: $('#iaN').value.trim() || null };
    const { data, error } = await sb.from('hq_studio_ideas').insert(row).select().single();
    if (error) { $('#iaAdd').disabled = false; console.error(error); return toast('تعذر الإضافة'); }
    st.ideas.unshift(data); if (row.url && typeof previewFor === 'function') previewFor(row.url);
    toast('اتضافت للبنك', 1100); renderAll(); setTimeout(() => $('#iaT') && $('#iaT').focus(), 50);
  };
  $('#iaAdd').onclick = add; $('#iaT').onkeydown = e => { if (e.key === 'Enter') add(); };
  $$('[data-ist]', v).forEach(s => s.onchange = async () => { const x = st.ideas.find(i => i.id === s.dataset.ist); if (x && await ideaUpdate(x, { status: s.value })) renderAll(); });
  $$('[data-irm]', v).forEach(b => b.onclick = async () => {
    if (!confirm('حذف الفكرة؟')) return;
    const { error } = await sb.from('hq_studio_ideas').delete().eq('id', b.dataset.irm);
    if (error) return toast('تعذر الحذف');
    st.ideas = st.ideas.filter(i => i.id !== b.dataset.irm); renderAll();
  });
  $$('[data-i2p]', v).forEach(b => b.onclick = () => { const x = st.ideas.find(i => i.id === b.dataset.i2p); if (x) newStudioPost({ idea: x }); });
}
/* The next free slot day for a pillar, from this week on */
function nextSlot(pillar) {
  const pl = STU_PILLARS[pillar] || STU_PILLARS.styling, taken = new Set(S.studio.posts.map(p => p.post_date));
  let ws = weekStart(today());
  for (let i = 0; i < 26; i++, ws = addDays(ws, 7)) { const d = addDays(ws, pl.d); if (d >= today() && !taken.has(d)) return d; }
  return null;
}
function pickIdeaForSlot(pillar, day) {
  const ideas = S.studio.ideas.filter(x => x.status === 'new').sort((a, b) => (a.pillar === pillar ? 0 : 1) - (b.pillar === pillar ? 0 : 1));
  const ov = stackOverlay('<div class="sh"><b class="grow">' + esc(STU_PILLARS[pillar].n) + ' · ' + fmtDay(day) + '</b><button class="btn ghost sm" data-close>' + ic('x') + '</button></div><div class="sb">' +
    (ideas.length ? '<div class="ppick">' + ideas.map(x => '<button class="pprow" data-pi="' + x.id + '"><span class="grow"><b dir="auto">' + esc(x.title) + '</b><span class="muted small">' + esc(IDEA_SRC[x.source] || '') + (x.pillar ? ' · ' + STU_PILLARS[x.pillar].n : '') + '</span></span></button>').join('') + '</div>' : '<div class="empty">مفيش أفكار جديدة في البنك</div>') +
    '<button class="btn" id="piBlank" style="width:100%;margin-top:10px">+ بوست جديد من غير فكرة</button></div>');
  $$('[data-pi]', ov).forEach(b => b.onclick = () => { ov.remove(); newStudioPost({ idea: S.studio.ideas.find(i => i.id === b.dataset.pi), pillar, day }); });
  $('#piBlank', ov).onclick = () => { ov.remove(); newStudioPost({ pillar, day }); };
}

/* ───────── NEW POST ───────── */
function newStudioPost(pre) {
  const idea = pre.idea, pillar = pre.pillar || (idea && idea.pillar) || 'styling';
  const day = pre.day || nextSlot(pillar) || '';
  const root = sheet('<div class="sh"><b class="grow">بوست جديد ' + privPill() + '</b><button class="btn ghost sm" id="x">' + ic('x') + '</button></div><div class="sb">' +
    '<label class="lb">العنوان</label><input class="inp" id="npT" dir="auto" value="' + esc(idea ? idea.title : '') + '" placeholder="مثال: كوت واحد، ٣ لبسات">' +
    '<div class="g2"><div><label class="lb">العمود</label><select class="inp" id="npP">' + Object.entries(STU_PILLARS).map(([k, p]) => '<option value="' + k + '"' + (k === pillar ? ' selected' : '') + '>' + p.n + '</option>').join('') + '</select></div>' +
    '<div><label class="lb">يوم النشر</label><input type="date" class="inp" id="npD" value="' + esc(day) + '"></div></div>' +
    '<label class="lb">الهوك (أول ثانيتين على الشاشة)</label><input class="inp" id="npH" dir="auto" placeholder="الجملة اللي توقف السكرول">' +
    (idea && idea.note ? '<div class="alert" style="margin-top:10px">' + ic('bulb', 14) + ' ' + esc(idea.note) + '</div>' : '') +
    '</div><div class="sf"><button class="btn pri" id="npSave">إنشاء</button></div>');
  $('#x').onclick = closeSheet;
  $('#npP').onchange = () => { if (!pre.day) { const d = nextSlot($('#npP').value); if (d) $('#npD').value = d; } };
  $('#npSave').onclick = async () => {
    const title = $('#npT').value.trim(); if (!title) { $('#npT').focus(); return toast('اكتب عنوان'); }
    $('#npSave').disabled = true;
    // shots from the idea's framing codes, one per code
    const codes = idea && idea.framing ? idea.framing.split(/[\s,،]+/).map(s => s.toUpperCase()).filter(c => FRM[c]) : [];
    const shots = codes.map(c => ({ id: uid(), title: FRM[c].n, framing: c, corner: '', product_ids: [], no_face: false, done: false }));
    const row = { title, pillar: $('#npP').value, post_date: $('#npD').value || null, hook: $('#npH').value.trim() || null, shots, idea_id: idea ? idea.id : null, stage: 'planned' };
    const { data, error } = await sb.from('hq_studio_posts').insert(row).select().single();
    if (error) { $('#npSave').disabled = false; console.error(error); return toast('تعذر الإنشاء'); }
    S.studio.posts.push(data);
    if (idea) await ideaUpdate(idea, { status: 'planned', post_id: data.id });
    push(stuOthers(), '🎬 بوست جديد في الاستوديو', data.title);
    if (S.route !== 'studio') go('studio');
    openStudioPost(data.id);
  };
  setTimeout(() => $('#npT') && $('#npT').focus(), 80);
}

/* ───────── POST SHEET ───────── */
async function openStudioPost(id) {
  let p = stuById(id);
  if (!p) { const { data } = await sb.from('hq_studio_posts').select('*').eq('id', id).maybeSingle(); if (!data) return toast('البوست مش موجود أو خاص'); S.studio.posts.push(data); p = data; }
  S.openStudioId = id; S.openId = null;
  if (location.hash !== '#studio=' + id) history.replaceState(null, '', '#studio=' + id);
  renderStudioPost(p);
}
function closeStudioPost() { S.openStudioId = null; $('#sheetRoot').innerHTML = ''; if (/^#studio=/.test(location.hash)) history.replaceState(null, '', '#/' + S.route); }
const stuTabOf = p => S.stuTab[p.id] || (STI[p.stage] >= STI.editing ? 'edit' : p.stage === 'shooting' ? 'shots' : 'script');

function renderStudioPost(p) {
  const ok = S.studio.ok, tab = ok ? stuTabOf(p) : 'edit', idx = STI[p.stage] ?? 0, miss = faceMissing(p);
  const sb_ = $('#sheetRoot .sb'), top = sb_ && S._stuScroll === p.id ? sb_.scrollTop : 0;
  const tabs = [['script', 'السكريبت'], ['shots', 'اللقطات'], ['edit', 'المونتاج والنشر']];
  let alert = '';
  if (p.editor_note && p.stage === 'editing') alert += '<div class="alert warn"><b>ملاحظات على المونتاج:</b> ' + esc(p.editor_note) + '</div>';
  if (ok && STI[p.stage] <= STI.shooting && (p.shots || []).length && miss) alert += '<div class="alert warn">' + ic('eye', 15) + ' ' + miss + ' لقطة لسه محتاجة تأكيد «مفيش وش» قبل المونتاج</div>';
  sheet('<div class="sh">' + stuTag(p.stage) + pillarPill(p.pillar) + (p.shared ? sharedPill() : privPill()) + '<span class="grow"></span><button class="btn ghost sm" id="stuCopy" title="نسخ الرابط">' + ic('link') + '</button><button class="btn ghost sm" id="x">' + ic('x') + '</button></div>' +
    '<div class="sb">' + (ok ? '<input dir="auto" class="titleinp" data-pf="title" value="' + esc(p.title) + '">' : '<div class="titleinp" dir="auto">' + esc(p.title) + '</div>') +
    '<div class="stepper">' + STU_STAGES.map((s, i) => '<button class="' + (i < idx ? 'done' : i === idx ? 'cur' : '') + '" data-pstage="' + s.k + '"' + (ok ? '' : ' disabled') + '>' + s.n + '</button>').join('') + '</div>' +
    alert +
    (ok ? '<div class="ltabs" style="margin-top:12px">' + tabs.map(([k, n]) => '<button class="' + (k === tab ? 'on' : '') + '" data-ptab="' + k + '">' + n + (k === 'shots' && (p.shots || []).length ? ' <span class="c">' + p.shots.length + '</span>' : '') + '</button>').join('') + '</div>' : '') +
    '<div>' + (ok ? (tab === 'script' ? stuScriptHtml(p) : tab === 'shots' ? stuShotsHtml(p) : stuEditHtml(p)) : stuOutsideHtml(p)) + '</div></div>' +
    '<div class="sf">' + stuActions(p) + '</div>', { onClose: closeStudioPost });
  S._stuScroll = p.id;
  const s2 = $('#sheetRoot .sb'); if (s2 && top) s2.scrollTop = top;
  bindStudioPost(p);
}

const pfIn = (p, k, label, attrs) => '<div><label class="lb">' + label + '</label><input class="inp" data-pf="' + k + '" value="' + esc(p[k] || '') + '" ' + (attrs || '') + '></div>';
const pfTa = (p, k, label, rows, ph) => '<label class="lb">' + label + '</label><textarea dir="auto" class="inp" data-pf="' + k + '" rows="' + rows + '" placeholder="' + esc(ph || '') + '">' + esc(p[k] || '') + '</textarea>';
const prodList = ids => '<div class="plinks">' + (ids || []).map(id => { const x = typeof prod === 'function' && prod(id); return x ? '<div class="plink"><span class="pth" style="background-image:url(\'' + esc(shopImg(x.image, 160) || '') + '\')"></span><span class="grow plt"><b dir="auto">' + esc(x.title) + '</b><span class="muted small">' + prodPrice(x) + '</span></span></div>' : ''; }).join('') + '</div>';

function stuScriptHtml(p) {
  return '<div class="g2"><div><label class="lb">العمود</label><select class="inp" data-pf="pillar">' + Object.entries(STU_PILLARS).map(([k, x]) => '<option value="' + k + '"' + (k === p.pillar ? ' selected' : '') + '>' + x.n + '</option>').join('') + '</select></div>' + pfIn(p, 'post_date', 'يوم النشر (إنستجرام + تيك توك)', 'type="date"') + '</div>' +
    '<label class="lb">الهوك (أول ثانيتين على الشاشة)</label><input class="inp" dir="auto" data-pf="hook" value="' + esc(p.hook || '') + '" placeholder="الجملة اللي توقف السكرول">' +
    pfTa(p, 'voiceover', 'الفويس أوفر بصوت مها (مصري)', 6, 'اكتبوه سوا، ومها تسجله بالمايك في أوضة هادية') +
    (p.voiceover ? '<button class="btn sm ghost" id="voCopy" style="margin-top:6px">' + ic('copy', 14) + ' انسخي الفويس أوفر عشان تقريه وانتي بتسجلي</button>' : '') +
    pfTa(p, 'onscreen', 'الكلام اللي على الشاشة', 2, 'كلمات قصيرة فوق الفيديو') +
    pfTa(p, 'caption', 'الكابشن والهاشتاجات', 3, '') +
    '<label class="lb">الأكشن في الآخر</label><input class="inp" dir="auto" data-pf="cta" list="stuCta" value="' + esc(p.cta || '') + '" placeholder="اختاري أو اكتبي">' +
    '<datalist id="stuCta"><option value="اشتري القطعة من اللينك في البايو"><option value="ابعتيلنا صورتك وخدي ٥٪"><option value="احفظي البوست لبعدين"></datalist>' +
    '<label class="lb">قطع مهرة في البوست</label>' + prodList(p.product_ids) + '<button class="btn sm" id="pProds" style="margin-top:6px">' + ic('bag') + ' اختار من Shopify</button>' +
    pfTa(p, 'notes', 'ملاحظات', 2, '');
}

function stuShotsHtml(p) {
  const shots = p.shots || [];
  let h = '<div class="muted small" style="margin:4px 0 10px">كل لقطة: الكادر من غير وش، ركن البيت، القطعة، الحركة والإضاءة. علّمي «مفيش وش» بعد ما تتفرجي على اللقطة.</div>';
  h += shots.length ? '<div class="shots">' + shots.map((x, i) => {
    const f = FRM[x.framing];
    return '<div class="shot stu-shot' + (x.done ? ' is-done' : '') + '"><button class="chk' + (x.done ? ' on' : '') + '" data-sdone="' + esc(x.id) + '" aria-pressed="' + !!x.done + '" aria-label="اتصورت" title="اتصورت">' + ic('check', 14) + '</button>' +
      '<div class="grow"><input dir="auto" class="inp shot-t" data-sh="' + esc(x.id) + '" data-k="title" value="' + esc(x.title || '') + '" placeholder="وصف اللقطة">' +
      '<div class="shot-meta"><select class="mini" data-sh="' + esc(x.id) + '" data-k="framing"><option value="">الكادر: —</option>' + FRAMINGS.map(fr => '<option value="' + fr.k + '"' + (fr.k === x.framing ? ' selected' : '') + '>' + fr.k + ' · ' + fr.n + '</option>').join('') + '</select>' +
      '<select class="mini" data-sh="' + esc(x.id) + '" data-k="corner"><option value="">الركن: —</option>' + Object.entries(CORNERS).map(([k, c]) => '<option value="' + k + '"' + (k === x.corner ? ' selected' : '') + '>' + k + ' · ' + c.n + '</option>').join('') + '</select>' +
      '<button class="btn sm' + ((x.product_ids || []).length ? ' ghost' : '') + '" data-sprod="' + esc(x.id) + '">' + ic('bag') + ' ' + ((x.product_ids || []).length || 'القطعة') + '</button>' +
      ((x.product_ids || []).length && typeof pieceChip === 'function' ? '<span class="pchips">' + x.product_ids.map(pieceChip).join('') + '</span>' : '') + '</div>' +
      (f ? '<div class="stu-how small"><b>' + f.k + ':</b> ' + esc(f.how) + (f.risk ? '<br><span class="stu-risk">' + ic('alert', 12) + ' ' + esc(f.risk) + '</span>' : '') + '</div>' : '') +
      '<div class="g2"><input dir="auto" class="inp shot-n" data-sh="' + esc(x.id) + '" data-k="movement" value="' + esc(x.movement || '') + '" placeholder="الحركة"><input dir="auto" class="inp shot-n" data-sh="' + esc(x.id) + '" data-k="light" value="' + esc(x.light || '') + '" placeholder="الإضاءة: الشباك شمال / يمين / ورا"></div>' +
      '<input dir="auto" class="inp shot-n" data-sh="' + esc(x.id) + '" data-k="line" value="' + esc(x.line || '') + '" placeholder="جملة هتتقال (لو في)">' +
      '<button class="stu-face' + (x.no_face ? ' on' : '') + '" data-sface="' + esc(x.id) + '" aria-pressed="' + !!x.no_face + '">' + ic(x.no_face ? 'check' : 'eye', 15) + ' ' + (x.no_face ? 'اتأكدت: مفيش وش ولا انعكاس' : 'اتفرجت على اللقطة ومفيش وش؟ دوسي هنا') + '</button></div>' +
      '<div class="shot-ord"><button class="xbtn" data-smove="' + esc(x.id) + '" data-dir="-1"' + (i ? '' : ' disabled') + ' aria-label="لفوق">▲</button><button class="xbtn" data-smove="' + esc(x.id) + '" data-dir="1"' + (i < shots.length - 1 ? '' : ' disabled') + ' aria-label="لتحت">▼</button><button class="xbtn" data-srm="' + esc(x.id) + '" aria-label="حذف">' + ic('x', 14) + '</button></div></div>';
  }).join('') + '</div>' : '<div class="empty">مفيش لقطات لسه</div>';
  h += '<div class="linkrow" style="margin-top:10px"><input class="inp" id="shNew" dir="auto" placeholder="لقطة جديدة: مثال — الكوت على الشماعة وبعدين لابساه"><select class="mini" id="shNewF">' + FRAMINGS.map(fr => '<option value="' + fr.k + '">' + fr.k + ' · ' + fr.n + '</option>').join('') + '</select><button class="btn" id="shAdd">إضافة</button></div>';
  return h;
}

function stuEditHtml(p) {
  const c = p.content_id && S.items.find(i => i.id === p.content_id);
  const memberOpts2 = sel => '<option value="">—</option>' + S.team.map(m => '<option value="' + m.id + '"' + (m.id === sel ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('');
  return '<label class="lb">فولدر الكليبات الخام (Drive أو iCloud)</label><div class="linkrow"><input class="inp" data-pf="raw_link" dir="ltr" value="' + esc(p.raw_link || '') + '" placeholder="https://drive.google.com/…">' + (safeUrl(p.raw_link) ? '<a class="btn" href="' + esc(safeUrl(p.raw_link)) + '" target="_blank" rel="noopener">فتح</a>' : '') + '</div>' +
    '<div class="muted small" style="margin-top:4px">سمي الكليبات برقم اللقطة، وارفعي أحسن تيكات بس.</div>' +
    '<div class="sectitle">المشاركة مع الفريق</div>' +
    '<div class="card pad stu-share"><div class="row" style="gap:10px;align-items:flex-start"><button class="stu-switch' + (p.shared ? ' on' : '') + '" id="pShare" role="switch" aria-checked="' + !!p.shared + '" aria-label="مشاركة مع الفريق"><i></i></button>' +
    '<div class="grow"><b>' + (p.shared ? 'البوست ده متشارك مع الفريق' : 'البوست ده خاص بيكم انتو الاتنين') + '</b><div class="muted small">' + (p.shared ? 'أي حد في الفريق يقدر يشوفه، والمونتير يقدر يحط لينك المونتاج ويبعته للمراجعة بس. بنك الأفكار والبوستات التانية فاضلين خاصين.' : 'شاركيه لما يكون جاهز للمونتاج أو محتاجين مساعدة. هيتشارك البوست ده بس.') + '</div></div></div>' +
    '<div class="g2" style="margin-top:8px"><div><label class="lb">المونتير</label><select class="inp" data-pf="editor">' + memberOpts2(p.editor) + '</select></div><div></div></div></div>' +
    '<label class="lb">لينك المونتاج</label><div class="linkrow"><input class="inp" data-pf="edit_link" dir="ltr" value="' + esc(p.edit_link || '') + '" placeholder="https://…">' + (safeUrl(p.edit_link) ? '<a class="btn" href="' + esc(safeUrl(p.edit_link)) + '" target="_blank" rel="noopener">فتح</a>' : '') + '</div>' +
    pfTa(p, 'editor_note', 'ملاحظات المونتاج', 2, 'ملاحظات للمونتير أو منه') +
    '<label class="lb">لينك البوست بعد النشر</label><input class="inp" data-pf="post_url" dir="ltr" value="' + esc(p.post_url || '') + '" placeholder="https://instagram.com/…">' +
    '<div class="sectitle">بورد المحتوى</div>' +
    (c ? '<button class="linkbtn" data-openitem="' + c.id + '">' + ic('board', 14) + ' ' + esc(c.title) + ' · ' + SM[c.stage].n + ' — افتح الكارت</button>'
      : '<button class="btn" id="pToContent" style="width:100%">' + ic('board') + ' ابعت لبورد المحتوى (كارت للفريق)</button><div class="muted small" style="margin-top:4px">بيعمل كارت عادي في «المحتوى» بالسكريبت والكابشن والقطع، ويشارك البوست ده مع الفريق.</div>');
}

/* What someone outside the studio sees on a shared post */
function stuOutsideHtml(p) {
  const shots = p.shots || [];
  return '<div class="alert ok" style="margin-top:10px">' + ic('team', 14) + ' البوست ده من استوديو مها واتشارك معاك. مها مبتظهرش وشها: لو في أي فريم فيه وش أو انعكاس، شيله أو اعمله بلور.</div>' +
    (p.hook ? '<label class="lb">الهوك</label><div class="card pad" dir="auto">' + esc(p.hook) + '</div>' : '') +
    (p.voiceover ? '<label class="lb">الفويس أوفر</label><div class="card pad" dir="auto" style="white-space:pre-wrap">' + esc(p.voiceover) + '</div>' : '') +
    (p.onscreen ? '<label class="lb">الكلام اللي على الشاشة</label><div class="card pad" dir="auto" style="white-space:pre-wrap">' + esc(p.onscreen) + '</div>' : '') +
    (p.caption ? '<label class="lb">الكابشن</label><div class="card pad" dir="auto" style="white-space:pre-wrap">' + esc(p.caption) + '</div>' : '') +
    (shots.length ? '<label class="lb">اللقطات</label><div class="shots">' + shots.map((x, i) => '<div class="shot mini"><span class="stu-corner">' + (i + 1) + '</span><div class="grow"><b class="shot-tt" dir="auto">' + esc(x.title || '') + '</b><span class="muted small">' + (FRM[x.framing] ? x.framing + ' · ' + esc(FRM[x.framing].n) : '') + (x.line ? ' · «' + esc(x.line) + '»' : '') + '</span></div></div>').join('') + '</div>' : '') +
    (safeUrl(p.raw_link) ? '<a class="btn" style="width:100%;margin-top:12px" href="' + esc(safeUrl(p.raw_link)) + '" target="_blank" rel="noopener">' + ic('folder') + ' الكليبات الخام</a>' : '') +
    '<label class="lb">لينك المونتاج</label><input class="inp" data-pf="edit_link" dir="ltr" value="' + esc(p.edit_link || '') + '" placeholder="https://…">' +
    pfTa(p, 'editor_note', 'ملاحظات المونتاج', 2, '');
}

function stuActions(p) {
  const s = p.stage, ok = S.studio.ok;
  if (!ok) return s === 'editing' ? '<button class="btn pri" data-pa="to:review">سلّمت المونتاج — للمراجعة</button>' : '<div class="muted small grow" style="text-align:center;padding:8px">' + (s === 'review' ? 'المونتاج عند مها ومحمد للمراجعة' : STM[s].n) + '</div>';
  if (s === 'planned') return '<button class="btn pri" data-pa="to:shooting">ابدأ التصوير</button>';
  if (s === 'shooting') return '<button class="btn pri" data-pa="to:editing">خلص التصوير — للمونتاج</button>';
  if (s === 'editing') return '<button class="btn pri" data-pa="to:review">المونتاج جاهز — للمراجعة</button>';
  if (s === 'review') return '<button class="btn ok" data-pa="to:ready">موافقة — جاهز للنشر</button><button class="btn bad" data-pa="changes">طلب تعديل</button>';
  if (s === 'ready') return '<button class="btn pri" data-pa="posted">اتنشر</button>';
  return '<div class="muted small grow" style="text-align:center;padding:8px">' + (safeUrl(p.post_url) ? '<a href="' + esc(safeUrl(p.post_url)) + '" target="_blank" rel="noopener">افتح البوست المنشور</a>' : 'منشور') + '</div>';
}

async function moveStudio(p, to, extra = {}) {
  const ok = S.studio.ok;
  if (ok && STI[to] >= STI.editing && faceMissing(p)) { S.stuTab[p.id] = 'shots'; renderStudioPost(p); return toast('قبل المونتاج: أكدي «مفيش وش» في كل لقطة', 2800); }
  if (ok && to === 'editing' && !safeUrl(p.raw_link) && !confirm('مفيش لينك للكليبات الخام لسه. تكملي برضه؟')) return;
  if (!(await stuUpdate(p, { stage: to, ...extra }, true))) return;
  const owners = S.studio.members.length ? S.studio.members : adminIds();   // outside the studio the member list is hidden: the admins are Mohamed and Maha
  const team = [...owners, p.editor].filter(Boolean);
  if (to === 'editing' && p.editor && p.shared) push([p.editor], '✂️ مونتاج جديد من استوديو مها', p.title);
  else if (to === 'review') push(owners, '👀 مونتاج للمراجعة', p.title);
  else if (to === 'posted') push(team, '📣 اتنشر', p.title);
  else push(stuOthers(), STM[to].n, p.title);
  if (to === 'posted' && p.idea_id) { const x = S.studio.ideas.find(i => i.id === p.idea_id); if (x) ideaUpdate(x, { status: 'posted' }); }
  toast('اتنقل إلى «' + STM[to].n + '»');
  delete S.stuTab[p.id];
  renderStudioPost(p); renderAllBgStudio();
}

async function sendToContent(p) {
  if (!confirm('هيتعمل كارت في بورد المحتوى، والبوست ده هيتشارك مع الفريق. تكمل؟')) return;
  const map = { planned: 'script', shooting: 'shoot', editing: 'edit', review: 'review', ready: 'approved', posted: 'posted' };
  const brief = ['من استوديو مها — الوش مبيظهرش في أي فريم.', p.hook ? 'الهوك: ' + p.hook : '', p.onscreen ? 'على الشاشة: ' + p.onscreen : '',
    (p.shots || []).length ? 'اللقطات:\n' + p.shots.map((x, i) => (i + 1) + '. ' + (x.title || '') + (x.framing ? ' (' + x.framing + ')' : '')).join('\n') : ''].filter(Boolean).join('\n');
  const row = { title: p.title, type: 'reel', stage: map[p.stage] || 'script', owner: p.editor || S.me.id, created_by: S.me.id, brief, script: p.voiceover || null, caption: p.caption || null,
    product_ids: p.product_ids || [], product: (p.product_ids || [])[0] && typeof prod === 'function' && prod(p.product_ids[0]) ? prod(p.product_ids[0]).title : null,
    drive_link: safeUrl(p.raw_link) || null, platforms: ['instagram', 'tiktok'], publish_date: p.post_date || null, pillar: STU_PILLAR_TO_CONTENT[p.pillar] || null, post_url: safeUrl(p.post_url) || null };
  const { data, error } = await sb.from('hq_content').insert(row).select().single();
  if (error) { console.error(error); return toast('تعذر عمل الكارت'); }
  S.items.unshift(data);
  await logAct(data.id, 'create', null, data.stage, 'من استوديو مها');
  if (await stuUpdate(p, { content_id: data.id, shared: true }, true)) {
    if (data.owner && data.owner !== S.me.id) push([data.owner], '🎬 كارت جديد من استوديو مها', data.title);
    toast('اتعمل كارت في بورد المحتوى'); renderStudioPost(p); renderAllBgStudio();
  }
}

function bindStudioPost(p) {
  const root = $('#sheetRoot'), rer = () => renderStudioPost(p), ok = S.studio.ok;
  $('#x').onclick = closeStudioPost;
  $('#stuCopy').onclick = () => { const u = location.origin + location.pathname + '#studio=' + p.id; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => toast('اتنسخ الرابط'), () => prompt('انسخ:', u)); };
  $$('[data-ptab]', root).forEach(b => b.onclick = () => { S.stuTab[p.id] = b.dataset.ptab; rer(); });
  $$('[data-pstage]', root).forEach(b => b.onclick = () => { const to = b.dataset.pstage; if (to !== p.stage) moveStudio(p, to); });
  $$('[data-pf]', root).forEach(el => el.addEventListener('change', async () => {
    const k = el.dataset.pf; let v = el.value.trim();
    if (k === 'title' && !v) { el.value = p.title; return; }
    if (['raw_link', 'edit_link', 'post_url'].includes(k) && v && !safeUrl(v)) return toast('الرابط مش صحيح');
    const patch = { [k]: v || null };
    if (k === 'editor' && v && v !== p.editor && p.shared) push([v], '✂️ مونتاج عليك من استوديو مها', p.title);
    if (await stuUpdate(p, patch)) {
      if (k === 'edit_link' && v && !ok) push(adminIds(), '✂️ لينك مونتاج جديد', p.title);
      if (['title', 'post_date', 'pillar', 'editor', 'raw_link', 'edit_link', 'voiceover'].includes(k)) { rer(); renderAllBgStudio(); }
    }
  }));
  const vc = $('#voCopy'); if (vc) vc.onclick = () => (navigator.clipboard ? navigator.clipboard.writeText(p.voiceover || '') : Promise.reject()).then(() => toast('اتنسخ'), () => {});
  const pp = $('#pProds'); if (pp) pp.onclick = async () => { const ids = await pickProducts(p.product_ids || [], 'قطع مهرة في البوست'); if (ids === null) return; if (await stuUpdate(p, { product_ids: ids })) rer(); };
  const sh = $('#pShare');
  if (sh) sh.onclick = async () => {
    const to = !p.shared;
    if (!to && p.content_id && !confirm('البوست ليه كارت في بورد المحتوى، والكارت هيفضل ظاهر للفريق. تخليه خاص برضه؟')) return;
    if (await stuUpdate(p, { shared: to }, true)) { toast(to ? 'اتشارك مع الفريق' : 'رجع خاص'); if (to && p.editor) push([p.editor], '✂️ بوست من استوديو مها اتشارك معاك', p.title); rer(); renderAllBgStudio(); }
  };
  const tc = $('#pToContent'); if (tc) tc.onclick = () => sendToContent(p);
  $$('[data-openitem]', root).forEach(b => b.onclick = () => { closeStudioPost(); openItem(b.dataset.openitem); });

  // shots (the whole list is saved at once: only two people edit it)
  const setShots = async (fn, quiet = true) => { const shots = fn((p.shots || []).map(x => ({ ...x }))); if (await stuUpdate(p, { shots }, quiet)) rer(); };
  $$('[data-sh]', root).forEach(el => el.addEventListener('change', async () => {
    const id = el.dataset.sh, k = el.dataset.k, v = el.value.trim();
    if (k === 'title' && !v) return;
    const shots = (p.shots || []).map(x => x.id === id ? { ...x, [k]: v || null } : x);
    if (await stuUpdate(p, { shots }, true)) { toast('تم الحفظ', 900); if (k === 'framing' || k === 'corner') rer(); }
  }));
  $$('[data-sdone]', root).forEach(b => b.onclick = () => setShots(list => list.map(x => x.id === b.dataset.sdone ? { ...x, done: !x.done } : x)));
  $$('[data-sface]', root).forEach(b => b.onclick = () => setShots(list => list.map(x => x.id === b.dataset.sface ? { ...x, no_face: !x.no_face } : x)));
  $$('[data-srm]', root).forEach(b => b.onclick = () => { if (confirm('حذف اللقطة؟')) setShots(list => list.filter(x => x.id !== b.dataset.srm)); });
  $$('[data-smove]', root).forEach(b => b.onclick = () => setShots(list => { const i = list.findIndex(x => x.id === b.dataset.smove), j = i + +b.dataset.dir; if (i < 0 || j < 0 || j >= list.length) return list; [list[i], list[j]] = [list[j], list[i]]; return list; }));
  $$('[data-sprod]', root).forEach(b => b.onclick = async () => {
    const x = (p.shots || []).find(s => s.id === b.dataset.sprod); if (!x) return;
    const ids = await pickProducts(x.product_ids || [], 'القطعة في اللقطة دي'); if (ids === null) return;
    const add = ids.filter(id => !(p.product_ids || []).includes(id));
    const shots = p.shots.map(s => s.id === x.id ? { ...s, product_ids: ids } : s);
    if (await stuUpdate(p, { shots, ...(add.length ? { product_ids: [...(p.product_ids || []), ...add] } : {}) }, true)) rer();
  });
  const sa = $('#shAdd'), sn = $('#shNew');
  if (sa) { const add = () => { const t = sn.value.trim(); if (!t) return sn.focus(); sa.disabled = true; setShots(list => [...list, { id: uid(), title: t, framing: $('#shNewF').value, corner: '', product_ids: [], no_face: false, done: false }]).then(() => setTimeout(() => $('#shNew') && $('#shNew').focus(), 50)); }; sa.onclick = add; sn.onkeydown = e => { if (e.key === 'Enter') add(); }; }

  // footer
  $$('[data-pa]', root).forEach(b => b.onclick = async () => {
    const a = b.dataset.pa;
    if (a.startsWith('to:')) return moveStudio(p, a.slice(3), a === 'to:review' ? { editor_note: null } : {});
    if (a === 'changes') { const note = prompt('إيه التعديلات المطلوبة على المونتاج؟'); if (!note || !note.trim()) return; await moveStudio(p, 'editing', { editor_note: note.trim() }); if (p.editor) push([p.editor], '✏️ تعديلات على المونتاج', p.title + ' — ' + note.trim()); }
    if (a === 'posted') { const u = prompt('لينك البوست المنشور (اختياري):', p.post_url || ''); if (u === null) return; if (u.trim() && !safeUrl(u.trim())) return toast('الرابط مش صحيح'); await moveStudio(p, 'posted', u.trim() ? { post_url: safeUrl(u.trim()) } : {}); }
  });
}

/* ───────── WHO CAN SEE THE STUDIO ───────── */
function studioMembers() {
  const st = S.studio;
  const draw = () => '<div class="sh"><b class="grow">مين يشوف الاستوديو</b><button class="btn ghost sm" id="x">' + ic('x') + '</button></div><div class="sb">' +
    '<div class="muted small" style="margin-bottom:10px">أعضاء الاستوديو بيشوفوا كل البوستات وبنك الأفكار ويعدلوا فيهم. باقي الفريق بيشوف بس البوستات اللي اتشاركت.</div><div class="card">' +
    S.team.map(m => { const on = st.members.includes(m.id); return '<div class="srow" style="cursor:default">' + av(m.id) + '<span class="grow"><b>' + esc(m.name) + '</b><span class="muted small"> · ' + esc(m.title || '') + '</span></span>' +
      (m.id === S.me.id ? '<span class="pill okp">انت</span>' : '<button class="btn sm' + (on ? ' bad' : '') + '" data-mem="' + m.id + '">' + (on ? 'شيل' : 'ضيف') + '</button>') + '</div>'; }).join('') + '</div></div>';
  const bind = () => {
    $('#x').onclick = closeSheet;
    $$('[data-mem]', $('#sheetRoot')).forEach(b => b.onclick = async () => {
      const id = b.dataset.mem, on = st.members.includes(id);
      if (!on && !confirm(nameOf(id) + ' هيشوف كل حاجة في الاستوديو. تكمل؟')) return;
      const { error } = on ? await sb.from('hq_studio_members').delete().eq('member_id', id) : await sb.from('hq_studio_members').insert({ member_id: id, added_by: S.me.id });
      if (error) { console.error(error); return toast('تعذر الحفظ'); }
      st.members = on ? st.members.filter(x => x !== id) : [...st.members, id];
      if (!on) push([id], '🔑 اتضفت لاستوديو مها', 'تقدر تشوف البوستات وبنك الأفكار');
      sheet(draw()); bind(); renderAll();
    });
  };
  sheet(draw()); bind();
}

/* ───────── GUIDE (the playbook) ───────── */
function stuGuideHtml() {
  const sec = (t, body) => '<div class="sectitle">' + t + '</div><div class="card pad stu-guide">' + body + '</div>';
  return sec('القاعدة الأساسية: مفيش وش',
    '<p>مها هي صوت مهرة وإيديها، مش وشها. حكاية مهرة بتقول إن العميلة هي «الوش والقلب والموديل» بتاع البراند، وإن صاحبة البراند متبينش وشها بيقول نفس الكلام.</p><ul>' +
    '<li>ولا جزء من الوش في أي فريم: لا دقن ولا عينين ولا شفايف ولا بروفايل، ولا انعكاس.</li>' +
    '<li>قبل التصوير بصي على كل سطح: المرايات، الشبابيك بالليل، شاشة التليفزيون، الترابيزات الإزاز، النضارات، شاشة الموبايل.</li>' +
    '<li>مسموح: من الرقبة لتحت، من ورا، الإيدين، سيلويت، المراية والموبايل قدام الوش، الرجلين والمشي، تفاصيل القماش.</li>' +
    '<li>كل لقطة ليها زرار «مفيش وش». البوست مبيروحش للمونتاج غير لما كل اللقطات تتعلم.</li>' +
    '<li>المونتير بيقص أو يعمل بلور لأي فريم غلط، وعمره ما يسيبه.</li></ul>') +
    sec('إزاي بنشتغل',
      '<ol><li><b>نخطط سوا يوم السبت:</b> نختار ٣ أفكار من البنك ونكتب الهوك والفويس أوفر ونختار القطع.</li><li><b>مها بتصور في البيت:</b> بتمشي على اللقطات وتسجل الفويس أوفر لوحده وترفع الخام في فولدر.</li><li><b>المونتاج:</b> بنشارك البوست مع المونتير بس لما يكون جاهز.</li><li><b>الاتنين بيوافقوا:</b> مها على الوش والصوت، ومحمد على البراند والقطع والكابشن.</li><li><b>النشر:</b> إنستجرام وتيك توك، ٣ مرات في الأسبوع (الأحد تنسيقات، التلات حكاية، الخميس كواليس).</li></ol>') +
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
      '<b>بعد التسجيل</b><ul><li>اتفرجي على كل كليب: وش؟ انعكاس؟ حاجات شخصية؟ وبعدين علّمي «مفيش وش».</li><li>سمي الكليبات برقم البوست واللقطة.</li><li>ارفعي في فولدر البوست وعلّمي أحسن تيكات.</li><li>أي فكرة جت وانتي بتصوري؟ ضيفيها في بنك الأفكار تحت «لقيناها في التصوير».</li></ul>') +
    sec('حكاية مهرة',
      '<p>الحكاية متقسمة ٨ فصول في بنك الأفكار (حكاية البراند)، وكل فصل ريل ٣٠–٤٥ ثانية بصوت مها على إيديها. الفصل ٨ «إنتي الوش» بيشرح ليه صاحبة البراند مبتظهرش وشها، ويتثبت أول البروفايل.</p><p class="muted small">المصدر: <a href="https://www.muhrastore.com/pages/our-story" target="_blank" rel="noopener">صفحة Our Story</a></p>');
}

VIEWS.studio = viewStudio;
