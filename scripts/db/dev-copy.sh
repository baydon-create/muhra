#!/usr/bin/env bash
# A private Muhra HQ on this computer: the real structure (tables, rules, triggers) from a backup, filled
# with made-up sample data from supabase/seed.sql. Nothing in it is real and nothing it does leaves it:
# no scheduled jobs, no Telegram/ntfy links, no customers. Try changes here before they reach the team.
#
#   BACKUP_PASSPHRASE=...  scripts/db/dev-copy.sh muhra-db-DATE.tar.gz.gpg
#   then serve the repo (python3 -m http.server 8000) and open  http://localhost:8000/?local
#   sign in as demo_admin (or nour, yara, omar) with the password  muhra-dev-123
#
# Needs Docker and the Supabase CLI. Stop it with:  supabase stop --workdir ~/.muhra-dev
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../.." && pwd)
file=$(cd "$(dirname "${1:?usage: dev-copy.sh BACKUP_FILE}")" && pwd)/$(basename "$1")
SB=${SUPABASE_BIN:-supabase}
dir=${DEV_DIR:-$HOME/.muhra-dev}
mkdir -p "$dir"
[ -f "$dir/supabase/config.toml" ] || [ -f "$dir/supabase/config.jsonc" ] || (cd "$dir" && $SB init >/dev/null)
$SB stop --workdir "$dir" --no-backup >/dev/null 2>&1 || true
$SB start --workdir "$dir" -x imgproxy,mailpit,edge-runtime,logflare,vector,supavisor >/dev/null
url=postgresql://postgres:postgres@127.0.0.1:54322/postgres
STRUCTURE_ONLY=1 TARGET_URL=$url "$here/restore.sh" "$file"
psql "$url" -X -q -v ON_ERROR_STOP=1 -f "${SEED:-$repo/supabase/seed.sql}"
psql "$url" -X -q -At -c "select 'dev copy ready: ' || (select count(*) from public.team_members) || ' team records, '
  || (select count(*) from public.tasks) || ' tasks, ' || (select count(*) from auth.users) || ' logins'"
echo "open http://localhost:8000/?local after serving the repo; Studio: http://127.0.0.1:54323"
