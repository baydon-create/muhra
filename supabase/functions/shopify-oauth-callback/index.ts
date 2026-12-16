// ============================================================
// Muhra CRM — Shopify OAuth Callback Edge Function
// Exchanges authorization code for permanent access token
// Deploy: supabase functions deploy shopify-oauth-callback --no-verify-jwt
// Secrets: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SERVICE_ROLE_KEY
// ============================================================
const CLIENT_ID     = Deno.env.get("SHOPIFY_CLIENT_ID")!;
const CLIENT_SECRET = Deno.env.get("SHOPIFY_CLIENT_SECRET")!;
const SERVICE_ROLE  = Deno.env.get("SERVICE_ROLE_KEY")!;
const PROJECT_REF   = "ltwzmjqrlvqbndmipufm";

const cors = () => ({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
});
function json(o: unknown, status = 200) {
  return new Response(JSON.stringify(o), {
    status, headers: { "Content-Type": "application/json", ...cors() },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors() });
  const url  = new URL(req.url);
  const code = url.searchParams.get("code");
  const shop = url.searchParams.get("shop");
  if (!code || !shop) return json({ error: "Missing code or shop" }, 400);

  try {
    // Exchange code for permanent access token
    const r = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code }),
    });
    const d = await r.json();
    if (!d.access_token) return json({ error: "Token exchange failed", detail: d }, 400);

    // Save token + domain to Supabase secrets via Management API
    await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/secrets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${SERVICE_ROLE}` },
      body: JSON.stringify([
        { name: "SHOPIFY_ADMIN_TOKEN", value: d.access_token },
        { name: "SHOPIFY_DOMAIN",      value: shop },
      ]),
    });

    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});