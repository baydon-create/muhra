// Telegram webhook for @Muhra_team_bot. Only Telegram can call it (secret header).
// /start <code>  links the chat to the team member who generated the code in Muhra HQ.
// /stop          disconnects.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const HUB = 'https://baydon-create.github.io/muhra/';
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
let cache: Record<string, string> | null = null;
async function secrets() {
  if (cache) return cache;
  const { data } = await admin.from('hq_private').select('key,value').in('key', ['tg_bot_token', 'tg_webhook_secret']);
  cache = Object.fromEntries((data || []).map((r: any) => [r.key, r.value]));
  return cache!;
}
async function send(token: string, chat_id: number, text: string, button = true) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true,
      ...(button ? { reply_markup: { inline_keyboard: [[{ text: '📲 افتح Muhra HQ', url: HUB }]] } } : {}) }),
  });
}
const esc = (s: string) => String(s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

Deno.serve(async (req) => {
  try {
    const s = await secrets();
    if (!s.tg_webhook_secret || req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== s.tg_webhook_secret) return new Response('forbidden', { status: 403 });
    const upd = await req.json().catch(() => ({}));
    const msg = upd.message;
    if (!msg || !msg.chat || msg.chat.type !== 'private') return new Response('ok');
    const chat = msg.chat.id as number;
    const text = String(msg.text || '').trim();
    const tgName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.from?.username || '';

    const m = text.match(/^\/start(?:@\w+)?\s+([a-f0-9]{24})$/i);
    if (m) {
      const { data: row } = await admin.from('hq_telegram').select('member_id,code_expires').eq('link_code', m[1].toLowerCase()).maybeSingle();
      if (!row || new Date(row.code_expires) < new Date()) {
        await send(s.tg_bot_token, chat, '⚠️ الرابط ده انتهى. افتح Muhra HQ واضغط «ربط تليجرام» تاني.');
        return new Response('ok');
      }
      await admin.from('hq_telegram').update({ chat_id: null, linked_at: null }).eq('chat_id', chat).neq('member_id', row.member_id);
      await admin.from('hq_telegram').update({ chat_id: chat, tg_name: tgName, link_code: null, code_expires: null, linked_at: new Date().toISOString() }).eq('member_id', row.member_id);
      const { data: mem } = await admin.from('team_members').select('name').eq('id', row.member_id).maybeSingle();
      await send(s.tg_bot_token, chat, `✅ أهلاً <b>${esc(mem?.name || row.member_id)}</b>\nتليجرام اتربط بحسابك في Muhra HQ.\nمن دلوقتي هيوصلك هنا: المهام الجديدة، الموافقات، طلبات التعديل، التعليقات والمنشن، والبريفات.\n\nلإيقاف الإشعارات اكتب /stop`);
      return new Response('ok');
    }
    if (/^\/stop/.test(text)) {
      await admin.from('hq_telegram').update({ chat_id: null, linked_at: null }).eq('chat_id', chat);
      await send(s.tg_bot_token, chat, '🔕 وقفنا الإشعارات. تقدر ترجعها من Muhra HQ ← «ربط تليجرام».');
      return new Response('ok');
    }
    const { data: linked } = await admin.from('hq_telegram').select('member_id').eq('chat_id', chat).maybeSingle();
    await send(s.tg_bot_token, chat, linked
      ? '🔔 الإشعارات شغالة. البوت ده للتنبيهات بس، الرد والشغل من جوه Muhra HQ.'
      : '👋 عشان توصلك إشعارات Muhra HQ:\nافتح HQ ← اضغط «📨 ربط تليجرام» وهيرجعك هنا تلقائيًا.');
    return new Response('ok');
  } catch (e) {
    console.error(e);
    return new Response('ok');
  }
});
