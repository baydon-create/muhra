// Muhra notifications. Only signed-in active team members can send, only to team members.
// Channels (all used together, for whoever linked each one):
//   1) Telegram (@Muhra_team_bot)
//   2) ntfy (private topic per member, sent from the database via hq_ntfy_send)
//   3) OneSignal web push (only when the ONESIGNAL_API_KEY secret is set)
// Watchers (hq_private.notify_watchers, comma-separated member ids) get a copy of every notification
// sent to someone else, marked 👀 with who it was for. Not for their own actions or self-tests.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const ONESIGNAL_API_KEY = Deno.env.get('ONESIGNAL_API_KEY') || '';
const ONESIGNAL_APP_ID = '397aeb96-2c45-4cd8-9a5e-da6c2625281b';
const ORIGINS = ['https://baydon-create.github.io'];
const HUB = 'https://baydon-create.github.io/muhra/';

function cors(req: Request) {
  const o = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
const esc = (s: string) => String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

Deno.serve(async (req) => {
  const h = cors(req);
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ ok: false, error: 'not_signed_in' }, 401);
    const { data: team } = await admin.from('team_members').select('id,name,user_id,active');
    const sender = (team || []).find(m => m.user_id === user.id && m.active);
    if (!sender) return json({ ok: false, error: 'not_a_member' }, 403);

    const { external_ids, title, body, url } = await req.json();
    const valid = new Set((team || []).filter(m => m.active).map(m => m.id));
    const ids = [...new Set((Array.isArray(external_ids) ? external_ids : []).map(String))].filter(id => valid.has(id)).slice(0, 20);
    if (!ids.length) return json({ ok: false, error: 'no_recipients' }, 400);
    const link = typeof url === 'string' && url.startsWith(HUB) ? url.slice(0, 300) : HUB;
    const t = String(title || 'Muhra HQ').slice(0, 120), b = String(body || '').slice(0, 1500);
    const signature = sender.id && !ids.every(i => i === sender.id) ? `\n\n— ${sender.name || sender.id}` : '';

    const deliver = async (to: string[], t: string, b: string, signature: string) => {
      // 1) Telegram
      let telegram = 0;
      const { data: tok } = await admin.from('hq_private').select('value').eq('key', 'tg_bot_token').maybeSingle();
      const { data: chats } = await admin.from('hq_telegram').select('member_id,chat_id').in('member_id', to).not('chat_id', 'is', null);
      if (tok?.value && chats?.length) {
        const text = `<b>${esc(t)}</b>` + (b.trim() ? `\n${esc(b)}` : '') + (signature ? `\n\n<i>${esc(signature.trim())}</i>` : '');
        const results = await Promise.all(chats.map(c => fetch(`https://api.telegram.org/bot${tok.value}/sendMessage`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: c.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true,
            reply_markup: { inline_keyboard: [[{ text: '📲 افتح في Muhra HQ', url: link }]] } }),
        }).then(async r => {
          if (r.status === 403) await admin.from('hq_telegram').update({ chat_id: null, linked_at: null }).eq('member_id', c.member_id); // user blocked the bot
          return r.ok;
        }).catch(() => false)));
        telegram = results.filter(Boolean).length;
      }
      // 2) ntfy (queued from the database; plain text, first line = title)
      let ntfy = 0;
      try {
        const plain = t + '\n' + (b.trim() || t) + signature;
        const { data: n, error } = await admin.rpc('hq_ntfy_send', { p_members: to, p_text: plain, p_url: link, p_button: null, p_priority: 4 });
        if (error) console.error('ntfy', error); else ntfy = Number(n) || 0;
      } catch (e) { console.error('ntfy', e); }
      return { telegram, ntfy };
    };

    const { telegram, ntfy } = await deliver(ids, t, b, signature);

    // Copies for watchers who were not already recipients and did not send it themselves
    try {
      const { data: w } = await admin.from('hq_private').select('value').eq('key', 'notify_watchers').maybeSingle();
      const watchers = String(w?.value || '').split(',').map(x => x.trim())
        .filter(id => valid.has(id) && !ids.includes(id) && id !== sender.id);
      if (watchers.length && !ids.every(i => i === sender.id)) {
        const names = ids.map(i => (team || []).find(m => m.id === i)?.name || i).join('، ');
        await deliver(watchers, '👀 ' + t, b, `\n\nلـ: ${names}\nمن: ${sender.name || sender.id}`);
      }
    } catch (e) { console.error('watchers', e); }

    // 3) Web push (best effort, skipped when the secret is not set)
    let webpush = false;
    if (ONESIGNAL_API_KEY) {
      try {
        const filters: unknown[] = [];
        ids.forEach((id, i) => { if (i) filters.push({ operator: 'OR' }); filters.push({ field: 'tag', key: 'external_id', relation: '=', value: id }); });
        const res = await fetch('https://api.onesignal.com/notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Key ${ONESIGNAL_API_KEY}` },
          body: JSON.stringify({ app_id: ONESIGNAL_APP_ID, target_channel: 'push', headings: { en: t.slice(0, 80) }, contents: { en: (b || ' ').slice(0, 240) }, url: link, filters }),
        });
        const d = await res.json().catch(() => ({}));
        webpush = res.ok && !!(d as any).id;
      } catch (_) { /* ignore */ }
    }

    return json({ ok: telegram > 0 || ntfy > 0 || webpush, sent_to: ids.length, telegram, ntfy, webpush });
  } catch (err) {
    console.error(err);
    return json({ ok: false, error: 'server_error' }, 500);
  }
});
