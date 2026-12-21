# Edge functions

Copies of every server function running on the live Supabase project, saved on 2026-12-16.
Secrets are never in this code: each function reads them from Supabase secrets or `hq_private`.

Redeploy one with `supabase functions deploy <name>`; add `--no-verify-jwt` where the table says "no" (those are called by webhooks, schedules or public pages and do their own checks).

| Function | Live version | Login required (verify_jwt) |
|---|---|---|
| ci-thumbs | 3 | no |
| cod-api | 15 | no |
| ig-tiktok-sync | 4 | no |
| link-preview | 3 | yes |
| meta-token-refresh | 3 | no |
| meta-webhook | 14 | yes |
| muhra-advisor | 16 | no |
| send-push | 40 | yes |
| shopify-lookup | 18 | yes |
| shopify-oauth-callback | 10 | yes |
| shopify-products | 2 | yes |
| shopify-proxy | 18 | no |
| shopify-sales | 7 | no |
| team-admin | 8 | yes |
| telegram-bot | 2 | no |
| ugc-discover | 4 | yes |
| ugc-discover-meta | 4 | yes |

`shopify-sales`: the code here is newer than live version 7 (returns, edited orders and late returns are counted correctly) until it is redeployed.

Not saved: `tmp-reel-review`, `tmp-media-copy`, `tmp-reel-pipeline` (one-off helpers, to be removed).
