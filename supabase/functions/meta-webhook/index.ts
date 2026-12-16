// ============================================================
// Muhra CRM — Meta Webhook Edge Function
// Handles: (1) webhook verification, (2) incoming FB/IG messages,
//          (3) outbound replies sent from the CRM drawer.
// Deploy:  supabase functions deploy meta-webhook --no-verify-jwt
// ============================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// --- Secrets (set via: supabase secrets set KEY=value) ---
const SUPABASE_URL        = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE        = Deno.env.get("SERVICE_ROLE_KEY")!;        // service role, server-side only
const VERIFY_TOKEN        = Deno.env.get("META_VERIFY_TOKEN")!;       // you invent this string
const PAGE_ACCESS_TOKEN   = Deno.env.get("META_PAGE_TOKEN")!;         // from Meta, after approval
const APP_SECRET          = Deno.env.get("META_APP_SECRET") ?? "";    // optional signature check

const sb = createClient(SUPABASE_URL, SERVICE_ROLE);

// ---- helper: verify X-Hub-Signature-256 (optional but recommended) ----
async function validSignature(req: Request, raw: string): Promise<boolean> {
  if (!APP_SECRET) return true; // skip if not configured
  const sig = req.headers.get("x-hub-signature-256");
  if (!sig) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(APP_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const hex = [...new Uint8Array(mac)].map(b => b.toString(16).padStart(2, "0")).join("");
  return sig === `sha256=${hex}`;
}

// ---- fetch sender profile (name) from Graph API ----
async function fetchProfile(psid: string, platform: "fb" | "ig") {
  try {
    const fields = platform === "ig" ? "name,username" : "first_name,last_name";
    const url = `https://graph.facebook.com/v21.0/${psid}?fields=${fields}&access_token=${PAGE_ACCESS_TOKEN}`;
    const r = await fetch(url);
    const j = await r.json();
    if (platform === "ig") return { name: j.name || j.username || "Instagram user", handle: j.username ? "@" + j.username : null };
    return { name: [j.first_name, j.last_name].filter(Boolean).join(" ") || "Facebook user", handle: null };
  } catch { return { name: platform === "ig" ? "Instagram user" : "Facebook user", handle: null }; }
}

// ---- upsert an incoming message into the CRM ----
async function ingest(psid: string, text: string, platform: "fb" | "ig", ts: number) {
  // dedup on (psid, channel)
  const { data: existing } = await sb.from("crm_customers")
    .select("*").eq("psid", psid).eq("channel", platform).maybeSingle();

  const now = new Date(ts || Date.now()).toISOString();

  if (existing) {
    // append to message log; bump to "new" only if it was idle/lost
    const log = Array.isArray(existing.timeline) ? existing.timeline : [];
    log.push({ t: text, by: "Customer", at: now, dir: "in" });
    const revive = ["delivered", "lost"].includes(existing.stage);
    await sb.from("crm_customers").update({
      last_msg: text, last_contact: now, updated_at: now,
      timeline: log, ...(revive ? { stage: "new" } : {}),
    }).eq("id", existing.id);
  } else {
    const prof = await fetchProfile(psid, platform);
    await sb.from("crm_customers").insert({
      psid, channel: platform, name: prof.name, handle: prof.handle,
      last_msg: text, last_contact: now, updated_at: now, stage: "new",
      timeline: [{ t: text, by: "Customer", at: now, dir: "in" }],
    });
  }
}

// ---- parse a Meta webhook body (handles both FB Page + IG) ----
function extract(body: any): { psid: string; text: string; platform: "fb" | "ig"; ts: number }[] {
  const out: any[] = [];
  for (const entry of body.entry ?? []) {
    const events = entry.messaging ?? entry.standby ?? [];
    for (const e of events) {
      const psid = e.sender?.id;
      const text = e.message?.text;
      if (!psid || !text || e.message?.is_echo) continue;
      // IG events arrive under object "instagram"
      const platform = body.object === "instagram" ? "ig" : "fb";
      out.push({ psid, text, platform, ts: e.timestamp });
    }
  }
  return out;
}

// ---- send an outbound reply via Graph API ----
async function sendReply(psid: string, text: string, platform: "fb" | "ig") {
  const url = `https://graph.facebook.com/v21.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { id: psid },
      message: { text },
      messaging_type: "RESPONSE",
    }),
  });
  return await r.json();
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // ---- 1. Webhook verification (GET) ----
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token === VERIFY_TOKEN) {
      return new Response(challenge, { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }

  // ---- 2b. Outbound reply from the CRM (custom action=send) ----
  if (url.searchParams.get("action") === "send") {
    try {
      const { psid, text, platform, agent, customer_id } = await req.json();
      if (!psid || !text) return json({ error: "psid and text required" }, 400);
      const res = await sendReply(psid, text, platform === "ig" ? "ig" : "fb");
      // log it on the customer record
      if (customer_id) {
        const { data: c } = await sb.from("crm_customers").select("timeline").eq("id", customer_id).maybeSingle();
        const log = Array.isArray(c?.timeline) ? c!.timeline : [];
        log.push({ t: text, by: agent || "Agent", at: new Date().toISOString(), dir: "out" });
        await sb.from("crm_customers").update({
          timeline: log, last_msg: text, updated_at: new Date().toISOString(),
        }).eq("id", customer_id);
      }
      return json({ ok: true, meta: res });
    } catch (e) { return json({ error: String(e) }, 500); }
  }

  // ---- 2a. Incoming messages (POST) ----
  if (req.method === "POST") {
    const raw = await req.text();
    if (!(await validSignature(req, raw))) return new Response("Bad signature", { status: 401 });
    let body: any; try { body = JSON.parse(raw); } catch { return new Response("Bad JSON", { status: 400 }); }

    const msgs = extract(body);
    for (const m of msgs) {
      try { await ingest(m.psid, m.text, m.platform, m.ts); } catch (e) { console.error("ingest", e); }
    }
    // Meta requires a fast 200 or it retries
    return new Response("EVENT_RECEIVED", { status: 200 });
  }

  return new Response("Method not allowed", { status: 405 });
});

function json(o: unknown, status = 200) {
  return new Response(JSON.stringify(o), {
    status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}