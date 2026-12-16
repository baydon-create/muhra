// Muhra team management: admins add, edit, reset passwords, suspend/reactivate and remove members.
// Removing archives the member (kind 'former'): login deleted, gone from every list, name kept on past work.
// Runs with the service role on the server; callers must be signed-in active admins.
//
// Suspend: the member row stays (active = false) so their past work keeps their name, but the login is
// banned, open sessions are ended, the database refuses them everything, and no notification reaches them.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const ORIGINS = ['https://baydon-create.github.io'];
const DOMAIN = 'team.muhrastore.com';
const COLORS = ['#1a1a2e', '#5c3d2e', '#2d4a3e', '#3d3566', '#7c4a1e', '#1e3a5f', '#3d2e40', '#1a3a2e', '#4a2e1a', '#2e3a4a'];
const BAN = '876000h'; // ~100 years: banned until an admin reactivates

function cors(req: Request) {
  const o = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
const clean = (v: unknown, max = 60) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);
const initials = (n: string) => n.replace(/^Dr\.?\s*/i, '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';

Deno.serve(async (req) => {
  const h = cors(req);
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: { user }, error: ue } = await admin.auth.getUser(token);
    if (ue || !user) return json({ error: 'not_signed_in' }, 401);
    const { data: me } = await admin.from('team_members').select('id,role,active').eq('user_id', user.id).maybeSingle();
    if (!me || !me.active || me.role !== 'admin') return json({ error: 'admins_only' }, 403);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');

    const getMember = async (id: string) => {
      const { data } = await admin.from('team_members').select('id,name,role,active,user_id,can_approve,kind').eq('id', id).maybeSingle();
      return data && data.kind === 'person' ? data : null;   // archived and system records can't be managed
    };
    const countOthers = async (exceptId: string, col: 'role' | 'can_approve') => {
      let q = admin.from('team_members').select('id', { count: 'exact', head: true }).eq('active', true).neq('id', exceptId);
      q = col === 'role' ? q.eq('role', 'admin') : q.eq('can_approve', true);
      const { count } = await q;
      return count || 0;
    };
    // Activity log: this function writes with the server key, so name the admin who did it.
    const log = async (act: string, id: string, label: string | null, data: Record<string, unknown> | null = null) => {
      const { error } = await admin.from('hq_audit').insert({ actor: me.id, actor_uid: user.id, tbl: 'team_members', row_key: { id }, label, action: act, data });
      if (error) console.error('audit', error.message);
    };

    if (action === 'create') {
      const username = String(body.username || '').toLowerCase().trim();
      const name = clean(body.name), title = clean(body.title);
      const role = body.role === 'admin' ? 'admin' : 'member';
      const password = String(body.password || '');
      if (!/^[a-z][a-z0-9_]{2,19}$/.test(username)) return json({ error: 'bad_username' }, 400);
      if (!name) return json({ error: 'name_required' }, 400);
      if (password.length < 8) return json({ error: 'weak_password' }, 400);
      const { data: taken } = await admin.from('team_members').select('id').eq('id', username).maybeSingle();   // archived names stay taken
      if (taken) return json({ error: 'username_taken' }, 409);
      const { data: cu, error: ce } = await admin.auth.admin.createUser({
        email: `${username}@${DOMAIN}`, password, email_confirm: true,
        user_metadata: { member_id: username, must_change_password: true },
      });
      if (ce || !cu?.user) return json({ error: (ce?.message || '').toLowerCase().includes('already') ? 'username_taken' : 'auth_create_failed' }, 400);
      const color = /^#[0-9a-fA-F]{6}$/.test(body.color || '') ? body.color : COLORS[Math.floor(Math.random() * COLORS.length)];
      const { error: ie } = await admin.from('team_members').insert({ id: username, name, title: title || null, role, color, initials: initials(name), user_id: cu.user.id, active: true, can_approve: body.can_approve === true });
      if (ie) { await admin.auth.admin.deleteUser(cu.user.id); return json({ error: 'save_failed' }, 500); }
      await log('member_create', username, name, { role, can_approve: body.can_approve === true });
      return json({ ok: true, id: username });
    }

    if (action === 'update') {
      const m = await getMember(String(body.id || ''));
      if (!m) return json({ error: 'not_found' }, 404);
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined) { const n = clean(body.name); if (!n) return json({ error: 'name_required' }, 400); patch.name = n; patch.initials = initials(n); }
      if (body.title !== undefined) patch.title = clean(body.title) || null;
      if (body.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(body.color)) patch.color = body.color;
      if (body.role !== undefined) {
        const role = body.role === 'admin' ? 'admin' : 'member';
        if (m.active && m.role === 'admin' && role !== 'admin' && (await countOthers(m.id, 'role')) === 0) return json({ error: 'last_admin' }, 400);
        patch.role = role;
      }
      if (body.can_approve !== undefined) {
        const ca = body.can_approve === true;
        if (m.active && m.can_approve && !ca && (await countOthers(m.id, 'can_approve')) === 0) return json({ error: 'last_approver' }, 400);
        patch.can_approve = ca;
      }
      const { error } = await admin.from('team_members').update(patch).eq('id', m.id);
      if (error) return json({ error: 'save_failed' }, 500);
      await log('member_update', m.id, m.name, patch);
      return json({ ok: true });
    }

    if (action === 'reset_password') {
      const m = await getMember(String(body.id || ''));
      if (!m || !m.user_id) return json({ error: 'not_found' }, 404);
      const password = String(body.password || '');
      if (password.length < 8) return json({ error: 'weak_password' }, 400);
      const { data: au } = await admin.auth.admin.getUserById(m.user_id);
      const meta = { ...(au?.user?.user_metadata || {}), must_change_password: m.user_id !== user.id };
      const { error } = await admin.auth.admin.updateUserById(m.user_id, { password, user_metadata: meta });
      if (error) return json({ error: 'reset_failed' }, 500);
      await log('member_password_reset', m.id, m.name);
      return json({ ok: true });
    }

    if (action === 'suspend') {
      const m = await getMember(String(body.id || ''));
      if (!m) return json({ error: 'not_found' }, 404);
      if (m.id === me.id) return json({ error: 'cannot_suspend_self' }, 400);
      if (!m.active) return json({ ok: true, already: true });
      if (m.role === 'admin' && (await countOthers(m.id, 'role')) === 0) return json({ error: 'last_admin' }, 400);
      if (m.can_approve && (await countOthers(m.id, 'can_approve')) === 0) return json({ error: 'last_approver' }, 400);
      let to: string | null = body.transfer_to ? String(body.transfer_to) : null;
      if (to) { const t = await getMember(to); if (!t || t.id === m.id || !t.active) to = null; }
      // 0) Optional handover of open work (content not yet posted, tasks not done). Finished work keeps their name.
      let moved = null;
      if (to) {
        const { data, error: he } = await admin.rpc('hq_admin_handover', { p_from: m.id, p_to: to });
        if (he) return json({ error: 'transfer_failed' }, 500);
        moved = data;
      }
      // 1) Database: from this moment every permission check and every notification skips them.
      const { error: se } = await admin.from('team_members')
        .update({ active: false, suspended_at: new Date().toISOString(), suspended_by: me.id }).eq('id', m.id);
      if (se) return json({ error: 'save_failed' }, 500);
      if (m.user_id) {
        // 2) Login: banned, so signing in and refreshing a session both fail.
        const { error: be } = await admin.auth.admin.updateUserById(m.user_id, { ban_duration: BAN });
        if (be) {
          await admin.from('team_members').update({ active: true, suspended_at: null, suspended_by: null }).eq('id', m.id);
          return json({ error: 'suspend_failed' }, 500);
        }
        // 3) Devices already signed in are signed out.
        const { error: xe } = await admin.rpc('hq_admin_end_sessions', { p_user: m.user_id });
        if (xe) console.error('end sessions', xe);
      }
      // 4) Web push: forget their browser subscriptions (Telegram/ntfy links stay, but get nothing while suspended).
      await admin.from('push_tokens').delete().eq('user_id', m.id);
      await log('member_suspend', m.id, m.name, { transfer_to: to, moved });
      return json({ ok: true, moved });
    }

    if (action === 'reactivate') {
      const m = await getMember(String(body.id || ''));
      if (!m) return json({ error: 'not_found' }, 404);
      if (m.user_id) {
        const { error: be } = await admin.auth.admin.updateUserById(m.user_id, { ban_duration: 'none' });
        if (be) return json({ error: 'reactivate_failed' }, 500);
      }
      const { error } = await admin.from('team_members').update({ active: true, suspended_at: null, suspended_by: null }).eq('id', m.id);
      if (error) return json({ error: 'save_failed' }, 500);
      await log('member_reactivate', m.id, m.name);
      return json({ ok: true });
    }

    if (action === 'delete') {
      const m = await getMember(String(body.id || ''));
      if (!m) return json({ error: 'not_found' }, 404);
      if (m.id === me.id) return json({ error: 'cannot_delete_self' }, 400);
      if (m.active && m.role === 'admin' && (await countOthers(m.id, 'role')) === 0) return json({ error: 'last_admin' }, 400);
      if (m.active && m.can_approve && (await countOthers(m.id, 'can_approve')) === 0) return json({ error: 'last_approver' }, 400);
      let to: string | null = body.transfer_to ? String(body.transfer_to) : null;
      if (to) { const t = await getMember(to); if (!t || t.id === m.id || !t.active) to = null; }
      const { data: moved, error: te } = await admin.rpc('hq_admin_transfer', { p_from: m.id, p_to: to });
      if (te) return json({ error: 'transfer_failed' }, 500);
      // The row is archived, not removed: everything they ever did keeps pointing at it (and showing their name),
      // but they leave every list, can't sign in and get no notifications.
      const { error: de } = await admin.from('team_members').update({
        kind: 'former', active: false, user_id: null, role: 'member', can_approve: false,
        suspended_at: new Date().toISOString(), suspended_by: me.id,
      }).eq('id', m.id);
      if (de) return json({ error: 'delete_failed' }, 500);
      await admin.from('hq_telegram').delete().eq('member_id', m.id);
      await admin.from('hq_ntfy').delete().eq('member_id', m.id);
      await admin.from('hq_studio_members').delete().eq('member_id', m.id);
      if (m.user_id) {
        await admin.rpc('hq_admin_end_sessions', { p_user: m.user_id });
        const { data: au } = await admin.auth.admin.getUserById(m.user_id);
        // Team-only accounts are removed for good. A personal email account (used for other tools too)
        // loses all team access because the archived row no longer points at it.
        if (au?.user?.email?.endsWith('@' + DOMAIN)) await admin.auth.admin.deleteUser(m.user_id);
      }
      await log('member_delete', m.id, m.name, { transfer_to: to, moved });
      return json({ ok: true, moved });
    }

    return json({ error: 'unknown_action' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'server_error' }, 500);
  }
});
