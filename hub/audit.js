'use strict';
/* Activity log + trash (admins only).
   Trash: everything deleted in the last 30 days, grouped by what was deleted together (a card with its comments,
   an expense with its cash entry). Restoring puts the whole group back and relinks what pointed at it.
   Log: who added, edited or deleted what, with old → new per field. Kept 180 days. */

const AU_TBL = {
  hq_content: 'كارت محتوى', tasks: 'مهمة', comments: 'تعليق على مهمة', hq_comments: 'تعليق على كارت', brief_comments: 'تعليق على بريف',
  maha_briefs: 'بريف', chat: 'رسالة شات', edit_requests: 'طلب تعديل', hq_activity: 'نشاط كارت', hq_shoots: 'جلسة تصوير',
  hq_shoot_budget: 'ميزانية تصوير', hq_studio_posts: 'بوست الاستوديو', hq_studio_ideas: 'فكرة استوديو', hq_studio_members: 'عضو استوديو',
  hq_ads: 'إعلان منافس', hq_fin_cash: 'حركة فلوس', hq_fin_expenses: 'مصروف', hq_fin_payroll: 'مرتب', hq_fin_employees: 'موظف',
  hq_fin_accounts: 'حساب فلوس', hq_fin_sales: 'مبيعات شهر', hq_fin_settings: 'إعدادات المالية', team_members: 'عضو فريق', profiles: 'صورة عضو',
  ci_competitors: 'حساب منافس / كريتور', ci_posts: 'بوست منافس', ci_snapshots: 'أرقام منافس يومية', ci_post_stats: 'أرقام بوست',
  ugc_creators: 'كريتور', ugc_outreach: 'تواصل مع كريتور', ugc_applications: 'طلب كريتور', ugc_discover: 'كريتور مقترح', ugc_settings: 'إعدادات UGC',
  crm_customers: 'عميل', hq_events: 'بازار', hq_event_items: 'منتج في بازار'
};
const AU_GROUPS = {
  content: ['hq_content', 'hq_comments', 'hq_activity', 'hq_shoots', 'hq_shoot_budget', 'hq_studio_posts', 'hq_studio_ideas', 'hq_studio_members'],
  work: ['tasks', 'comments', 'edit_requests', 'maha_briefs', 'brief_comments', 'chat', 'hq_events', 'hq_event_items'],
  money: ['hq_fin_cash', 'hq_fin_expenses', 'hq_fin_payroll', 'hq_fin_employees', 'hq_fin_accounts', 'hq_fin_sales', 'hq_fin_settings'],
  team: ['team_members', 'profiles'],
  research: ['ci_competitors', 'ugc_creators', 'ugc_outreach', 'ugc_applications', 'ugc_discover', 'ugc_settings', 'hq_ads', 'crm_customers']
};
const AU_GROUP_N = { content: 'المحتوى والتصوير', work: 'المهام والبريفات والشات', money: 'المالية', team: 'الفريق', research: 'المنافسين والكريتورز' };
const AU_FIELD = {
  title: 'العنوان', name: 'الاسم', stage: 'المرحلة', status: 'الحالة', owner: 'المسؤول', helpers: 'المساعدين', assigned_to: 'مُسند لـ',
  due_date: 'آخر ميعاد', deadline: 'آخر ميعاد', publish_date: 'ميعاد النشر', priority: 'الأولوية', description: 'الوصف', text: 'النص',
  caption: 'الكابشن', script: 'السكريبت', brief: 'البريف', hook: 'الهوك', amount: 'المبلغ', category: 'التصنيف', vendor: 'المورد',
  note: 'ملاحظة', method: 'طريقة الدفع', account_id: 'الحساب', spent_on: 'التاريخ', txn_date: 'التاريخ', role: 'الصلاحية',
  can_approve: 'يوافق على المحتوى', active: 'نشط', type: 'النوع', platforms: 'المنصات', pillar: 'المحور', product: 'المنتج',
  product_ids: 'المنتجات', content_id: 'الكارت المربوط', shoot_id: 'جلسة التصوير', changes_note: 'ملاحظة التعديل', approved_by: 'وافق عليه',
  approved_at: 'وقت الموافقة', posted_at: 'وقت النشر', post_url: 'رابط البوست', drive_link: 'رابط درايف', edit_link: 'رابط المونتاج',
  files: 'الملفات', attachments: 'المرفقات', links: 'الروابط', subtasks: 'المهام الفرعية', pinned: 'مثبتة', private: 'خاص',
  base: 'المرتب الأساسي', bonus: 'مكافأة', commission: 'عمولة', paid_on: 'تاريخ الصرف', period: 'الشهر', photo_url: 'الصورة',
  suspended_at: 'وقت الإيقاف', suspended_by: 'أوقفه', title_ar: 'العنوان', qty: 'الكمية', packed: 'اتعبّى', returned_qty: 'رجع', starts_on: 'أول يوم', ends_on: 'آخر يوم', place: 'المكان', closed_at: 'اتقفل', gates: 'الخطوات المقفولة', publish: 'بيانات النشر', shots: 'اللقطات'
};
const AU_VERB = {
  INSERT: 'أضاف', UPDATE: 'عدّل', DELETE: 'حذف', RESTORE: 'استرجع', member_create: 'أضاف عضو', member_update: 'عدّل بيانات عضو',
  member_password_reset: 'غيّر كلمة مرور', member_suspend: 'أوقف حساب', member_reactivate: 'رجّع حساب', member_delete: 'حذف عضو نهائيًا'
};
const AU_VERB_CLS = { DELETE: 'aubad', member_delete: 'aubad', member_suspend: 'aubad', RESTORE: 'okp', INSERT: 'okp', member_create: 'okp', member_reactivate: 'okp' };
const TRASH_DAYS = 30;

const auWho = id => id ? esc(nameOf(id)) : '<span class="muted">النظام</span>';
const auTbl = t => AU_TBL[t] || t;
function auAgo(ts) {
  const m = Math.round((Date.now() - new Date(ts)) / 6e4);
  if (m < 1) return 'دلوقتي';
  if (m < 60) return 'من ' + m + ' دقيقة';
  const h = Math.round(m / 60); if (h < 24) return 'من ' + h + ' ساعة';
  const d = Math.round(h / 24); return d === 1 ? 'امبارح' : 'من ' + d + ' يوم';
}
const auVal = v => '<bdi>' + auVal0(v) + '</bdi>';   // isolate each value so "old ← new" reads right in RTL with English values
function auVal0(v) {
  if (v == null || v === '') return '<span class="muted">فاضي</span>';
  if (typeof v === 'boolean') return v ? 'أيوه' : 'لأ';
  if (Array.isArray(v)) return v.length ? esc(v.map(x => typeof x === 'object' ? (x && (x.name || x.title || x.url)) || '…' : (S.teamMap[x] ? nameOf(x) : x)).join('، ').slice(0, 160)) : '<span class="muted">فاضي</span>';
  if (typeof v === 'object') return '<span class="muted">(بيانات)</span>';
  const s = String(v);
  if (S.teamMap[s]) return esc(nameOf(s));
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return esc(fmtTime(s));
  return esc(s.length > 160 ? s.slice(0, 160) + '…' : s);
}

function viewAudit(v) {
  if (!isAdmin()) { v.innerHTML = '<div class="empty">الصفحة دي للمديرين فقط.</div>'; return; }
  const A = S.audit || (S.audit = { tab: 'trash', who: '', grp: '', q: '' });
  v.innerHTML = '<h1 class="ptitle">السجل والسلة</h1>' +
    '<div class="seg" role="tablist" style="margin-bottom:12px"><button role="tab" aria-selected="' + (A.tab === 'trash') + '" class="' + (A.tab === 'trash' ? 'on' : '') + '" data-autab="trash">' + ic('trash', 15) + ' سلة المحذوفات</button>' +
    '<button role="tab" aria-selected="' + (A.tab === 'log') + '" class="' + (A.tab === 'log' ? 'on' : '') + '" data-autab="log">' + ic('clock', 15) + ' سجل التغييرات</button></div>' +
    '<div id="auBody"><div class="empty">جاري التحميل…</div></div>';
  v.querySelectorAll('[data-autab]').forEach(b => b.onclick = () => { A.tab = b.dataset.autab; renderAll(); });
  (A.tab === 'trash' ? renderTrash : renderLog)($('#auBody', v));
}

/* ───────── TRASH ───────── */
async function renderTrash(box) {
  const { data, error } = await sb.from('hq_trash_groups').select('*').order('deleted_at', { ascending: false }).limit(200);
  if (!box.isConnected) return;
  if (error) { box.innerHTML = '<div class="alert bad">تعذر تحميل السلة: ' + esc(error.message) + '</div>'; return; }
  const rows = data || [];
  box.innerHTML = '<p class="muted small" style="margin:0 2px 10px">أي حاجة بتتحذف بتفضل هنا ' + TRASH_DAYS + ' يوم وبعدها بتتمسح نهائي. الاسترجاع بيرجّع الحاجة وكل اللي اتحذف معاها (زي تعليقات الكارت) ويربطها تاني بالمهام والبريفات.</p>' +
    (rows.length ? '<div class="card">' + rows.map(g => {
      const left = Math.max(0, TRASH_DAYS - Math.floor((Date.now() - new Date(g.deleted_at)) / 864e5));
      const extra = Object.entries(g.per_table || {}).map(([t, c]) => t === g.tbl ? (c > 1 ? (c - 1) + ' ' + auTbl(t) + ' كمان' : '') : c + ' ' + auTbl(t)).filter(Boolean);
      return '<div class="row" style="padding:10px 12px;border-bottom:1px solid var(--line);align-items:flex-start">' +
        '<div class="grow" style="min-width:0"><div class="muted small">' + esc(auTbl(g.tbl)) + '</div>' +
        '<div style="font-weight:700;overflow-wrap:anywhere">' + esc(g.label || '—') + '</div>' +
        (extra.length ? '<div class="muted small">ومعاه: ' + esc(extra.join('، ')) + '</div>' : '') +
        '<div class="muted small" style="margin-top:3px">حذفه ' + auWho(g.actor) + ' · ' + esc(auAgo(g.deleted_at)) + ' · ' + (left <= 3 ? '<b style="color:var(--bad)">' : '<span>') + 'باقي ' + left + ' يوم' + (left <= 3 ? '</b>' : '</span>') + '</div>' +
        '<div class="au-detail" data-audet="' + g.tx + '"></div></div>' +
        '<div class="au-col"><button class="btn sm ok" data-restore="' + g.tx + '">استرجاع</button><button class="btn sm" data-peek="' + g.tx + '">التفاصيل</button></div></div>';
    }).join('') + '</div>' : '<div class="empty">السلة فاضية. مفيش حاجة اتحذفت في آخر ' + TRASH_DAYS + ' يوم.</div>');
  box.querySelectorAll('[data-peek]').forEach(b => b.onclick = () => peekTrash(b.dataset.peek, box));
  box.querySelectorAll('[data-restore]').forEach(b => b.onclick = () => restoreTrash(b, box));
}
async function peekTrash(tx, box) {
  const el = box.querySelector('[data-audet="' + tx + '"]');
  if (el.innerHTML) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="muted small">جاري التحميل…</div>';
  const { data, error } = await sb.from('hq_trash').select('id,tbl,label,data').eq('tx', tx).is('restored_at', null).order('id').limit(50);
  if (error) { el.innerHTML = '<div class="alert bad">' + esc(error.message) + '</div>'; return; }
  const skip = new Set(['id', 'created_at', 'updated_at', 'stage_at', 'gates', 'publish', 'stage_data', 'shots', 'call_sheet']);
  el.innerHTML = '<div style="margin-top:8px;border-top:1px dashed var(--line);padding-top:6px">' + (data || []).map(r =>
    '<details style="margin:4px 0"><summary class="small"><b>' + esc(auTbl(r.tbl)) + '</b>: ' + esc(r.label || '—') + '</summary><div class="small" style="padding:4px 8px">' +
    Object.entries(r.data || {}).filter(([k, x]) => !skip.has(k) && x != null && x !== '' && !(Array.isArray(x) && !x.length)).slice(0, 18)
      .map(([k, x]) => '<div><span class="muted">' + esc(AU_FIELD[k] || k) + ':</span> ' + auVal(x) + '</div>').join('') + '</div></details>').join('') + '</div>';
}
async function restoreTrash(btn, box) {
  if (!confirm('ترجّع الحاجة دي وكل اللي اتحذف معاها؟')) return;
  btn.disabled = true; btn.textContent = 'جاري…';
  const { data, error } = await sb.rpc('hq_trash_restore', { p_tx: Number(btn.dataset.restore) });
  if (error) {
    btn.disabled = false; btn.textContent = 'استرجاع';
    toast(error.message.includes('studio_only') ? 'الحاجة دي من الاستوديو الخاص، أعضاء الاستوديو بس يرجعوها' : 'تعذر الاسترجاع: ' + error.message, 4000);
    return;
  }
  const r = data || {};
  toast(r.failed ? 'رجع ' + r.restored + ' وفضل ' + r.failed + ' مقدرش يرجع (الحاجة المرتبط بيها اتمسحت)' : 'اترجعت ✓' + (r.relinked ? ' واترابطت تاني بـ ' + r.relinked : ''), 3500);
  // bring the restored rows back into the screens that show them
  await Promise.allSettled([typeof loadItems === 'function' && loadItems(), typeof loadTasks === 'function' && loadTasks(), typeof loadBriefs === 'function' && loadBriefs()].filter(Boolean));
  if (typeof loadFin === 'function') try { loadFin(true); } catch (e) {}
  renderTrash(box);
}

/* ───────── LOG ───────── */
const LOG_PAGE = 60;
async function renderLog(box, more) {
  const A = S.audit;
  if (!more) A.rows = [];
  let q = sb.from('hq_audit').select('id,at,actor,tbl,label,action,changes,data').order('id', { ascending: false }).limit(LOG_PAGE);
  if (A.who === '_sys') q = q.is('actor', null); else if (A.who) q = q.eq('actor', A.who);
  if (A.grp) q = q.in('tbl', AU_GROUPS[A.grp]);
  if (A.act) q = A.act === 'member' ? q.like('action', 'member_%') : q.eq('action', A.act);
  if (A.q) q = q.ilike('label', '%' + A.q.replace(/[%_]/g, '') + '%');
  if (more && A.rows.length) q = q.lt('id', A.rows[A.rows.length - 1].id);
  const { data, error } = await q;
  if (!box.isConnected) return;
  if (error) { box.innerHTML = '<div class="alert bad">تعذر تحميل السجل: ' + esc(error.message) + '</div>'; return; }
  A.rows = A.rows.concat(data || []); A.end = (data || []).length < LOG_PAGE;
  const people = [...S.team, ...S.suspended, ...(S.former || [])];
  box.innerHTML = '<div class="row wrap" style="gap:6px;margin-bottom:10px">' +
    '<select class="inp" id="auWho" style="flex:1;min-width:120px"><option value="">كل الناس</option>' + people.map(m => '<option value="' + esc(m.id) + '"' + (A.who === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '<option value="_sys"' + (A.who === '_sys' ? ' selected' : '') + '>النظام (تلقائي)</option></select>' +
    '<select class="inp" id="auGrp" style="flex:1;min-width:120px"><option value="">كل الأقسام</option>' + Object.entries(AU_GROUP_N).map(([k, n]) => '<option value="' + k + '"' + (A.grp === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
    '<select class="inp" id="auAct" style="flex:1;min-width:110px"><option value="">كل الأفعال</option>' + [['INSERT', 'إضافة'], ['UPDATE', 'تعديل'], ['DELETE', 'حذف'], ['RESTORE', 'استرجاع'], ['member', 'إدارة الأعضاء']].map(([k, n]) => '<option value="' + k + '"' + (A.act === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select>' +
    '<input class="inp" id="auQ" placeholder="ابحث بالاسم أو العنوان" value="' + esc(A.q) + '" style="flex:2;min-width:160px"></div>' +
    (A.rows.length ? '<div class="card">' + A.rows.map(logRow).join('') + '</div>' +
      (A.end ? '<p class="muted small" style="text-align:center;margin-top:10px">السجل بيحتفظ بآخر 180 يوم.</p>' : '<button class="btn" id="auMore" style="width:100%;margin-top:10px">عرض أقدم</button>')
      : '<div class="empty">مفيش تغييرات' + (A.who || A.grp || A.act || A.q ? ' بالفلتر ده' : ' متسجلة لسه') + '.</div>');
  const re = () => renderLog(box);
  $('#auWho', box).onchange = e => { A.who = e.target.value; re(); };
  $('#auGrp', box).onchange = e => { A.grp = e.target.value; re(); };
  $('#auAct', box).onchange = e => { A.act = e.target.value; re(); };
  $('#auQ', box).oninput = e => { A.q = e.target.value.trim(); debounce('auq', re, 400); };
  const m = $('#auMore', box); if (m) m.onclick = () => { m.disabled = true; renderLog(box, true); };
  if (A.q) { const i = $('#auQ', box); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
function logRow(r) {
  const verb = AU_VERB[r.action] || r.action;
  const isMember = r.action.startsWith('member_');
  let body = '';
  if (r.action === 'UPDATE' && r.changes) {
    body = Object.entries(r.changes).slice(0, 8).map(([k, [o, n]]) => '<div class="small"><span class="muted">' + esc(AU_FIELD[k] || k) + ':</span> ' + auVal(o) + ' <span class="muted">←</span> ' + auVal(n) + '</div>').join('') +
      (Object.keys(r.changes).length > 8 ? '<div class="muted small">و ' + (Object.keys(r.changes).length - 8) + ' تغييرات تانية</div>' : '');
  } else if (isMember && r.data) {
    body = Object.entries(r.data).filter(([, x]) => x != null).map(([k, x]) => '<div class="small"><span class="muted">' + esc(AU_FIELD[k] || ({ transfer_to: 'الشغل اتنقل لـ', moved: 'اتنقل' })[k] || k) + ':</span> ' + (k === 'moved' && typeof x === 'object' ? esc(Object.entries(x).map(([a, b]) => b + ' ' + (a === 'content' ? 'كارت' : a === 'tasks' ? 'مهمة' : a)).join('، ')) : auVal(x)) + '</div>').join('');
  }
  return '<div class="row" style="padding:9px 12px;border-bottom:1px solid var(--line);align-items:flex-start">' +
    (r.actor ? av(r.actor, false, true) : '<span class="av sm" style="background:var(--line)">⚙</span>') +
    '<div class="grow" style="min-width:0"><div><b>' + auWho(r.actor) + '</b> <span class="pill ' + (AU_VERB_CLS[r.action] || '') + '" style="font-size:11px">' + esc(verb) + '</span> ' +
    (isMember ? '' : '<span class="muted small">' + esc(auTbl(r.tbl)) + '</span> ') + '<span style="overflow-wrap:anywhere">' + esc(r.label || '') + '</span></div>' +
    body + '<div class="muted small" title="' + esc(new Date(r.at).toLocaleString('ar-EG')) + '">' + esc(auAgo(r.at)) + ' · ' + esc(fmtTime(r.at)) + '</div></div></div>';
}

VIEWS.audit = viewAudit;
