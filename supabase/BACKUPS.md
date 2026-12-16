# Backups, restore and the dev copy

## What runs by itself

Every Friday at 01:37 Cairo time, the **Database backup** workflow (`.github/workflows/db-backup.yml`):

1. Copies the whole database: logins, team, cards, tasks, briefs, finance, studio, history, trash, scheduled jobs, rules on stored files.
2. Copies every stored file (task attachments and saved thumbnails).
3. Encrypts both with your backup passphrase and keeps them on the run's page: the database for 90 days, the files for 30 days.
4. **Restore test:** it rebuilds an empty Supabase, restores the backup into it and checks that every table has exactly the rows the backup holds and the same structure: tables, access rules, triggers, functions, links between records, logins and live-update tables. If anything is off, the run fails and GitHub emails you.
5. **Dev copy test:** it builds a copy with the real structure and the sample data in `supabase/seed.sql`, so a schema change that breaks the sample data shows up the same week.

You can also start it any time from GitHub: Actions → Database backup → Run workflow.

### One-time setup: three secrets

GitHub → the repository → Settings → Secrets and variables → Actions → New repository secret:

| Name | Where to get it |
|---|---|
| `SUPABASE_DB_URL` | Supabase → Connect → **Session pooler** connection string, with your database password in place of `[YOUR-PASSWORD]` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API Keys → `service_role` (secret) |
| `BACKUP_PASSPHRASE` | Make up a long passphrase and **store it somewhere safe outside GitHub** (a password manager). Without it no backup can be opened, not even by you. |

The repository is public, so anyone signed in to GitHub can download the run artifacts. That's why they are encrypted, and why the scripts only ever print table names and counts.

## Not in the backup (keep these somewhere yourself)

- Edge function secrets (Meta, Shopify, Telegram, Zernio, OneSignal keys): Supabase → Edge Functions → Secrets. The function code itself is in `supabase/functions/`.
- Auth settings (site URL, redirect URLs, email templates), set in the Supabase dashboard.
- n8n workflows, which live in n8n.

## Open a backup on your computer

Download the artifact from the run page (it arrives zipped), unzip it, then:

```bash
gpg -d muhra-db-2026-12-19.tar.gz.gpg | tar -xzf -      # asks for the passphrase
```

Inside: `roles.sql`, `schema.sql` (structure), `extras.sql` (rules on files, login triggers), `data.sql` (every row), `cron.sql` (scheduled jobs), `rows.tsv` (rows per table) and `taken_at`.

## Disaster recovery: rebuild in a new Supabase project

Needs `psql`, `gpg`, `python3` and a new Supabase project on Postgres 17.

```bash
# 1. Database (everything in one transaction: it either all lands or nothing does)
export BACKUP_PASSPHRASE='...'
export TARGET_URL='postgresql://...'          # the NEW project's session pooler string
KEEP_CRON=1 scripts/db/restore.sh muhra-db-DATE.tar.gz.gpg

# 2. Files
mkdir files && gpg -d muhra-files-DATE.tar.gpg | tar -C files -xf -
SUPABASE_URL=https://NEWREF.supabase.co SUPABASE_SERVICE_ROLE_KEY='...' python3 scripts/db/files.py restore files
```

Then point everything at the new project:

- Deploy the functions in `supabase/functions/` and add their secrets again.
- In the new database, replace the old project address `ltwzmjqrlvqbndmipufm` in the scheduled jobs and in the functions that call edge functions (`ci_thumbs_kick`, `meta_token_refresh_kick`, `hq_fin_shopify_kick`, and the `ig-tiktok-sync` job).
- In `hub/core.js`, set `SB_URL` and `SB_KEY` to the new project's URL and publishable key, then push.
- Update `SUPABASE_DB_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the `SUPABASE_URL` in the workflow so the weekly backup follows.

Leave out `KEEP_CRON=1` to restore without the scheduled jobs: nothing will post, sync or send notifications until you add them.

## The dev copy: a private Muhra HQ on your computer

The real structure with made-up people and content, for trying changes without touching the team's data. Needs Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development).

```bash
BACKUP_PASSPHRASE='...' scripts/db/dev-copy.sh muhra-db-DATE.tar.gz.gpg
python3 -m http.server 8000                   # from the repository folder
# open http://localhost:8000/?local and sign in as demo_admin / muhra-dev-123
```

`?local` only works on `localhost`, so the live site can never be pointed at a dev copy. In the copy, the team page buttons (add, suspend, remove) and the Shopify and Meta sync don't work, because edge functions don't run there. Everything else does. Stop it with `supabase stop --workdir ~/.muhra-dev`.

The sample data is in `supabase/seed.sql`:
- 5 demo logins: an admin, an approver, two members and one suspended member
- a former member and the bots
- tasks, cards at every stage, briefs and comments
