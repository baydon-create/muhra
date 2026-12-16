#!/usr/bin/env bash
# Muhra HQ database backup: roles, structure and every row, packed and encrypted into one file.
#   DB_URL=postgresql://...  BACKUP_PASSPHRASE=...  scripts/db/backup.sh OUT_DIR
# Needs the Supabase CLI (and Docker, which it uses for pg_dump), psql and gpg.
# Nothing it prints contains data: only table names and counts.
set -euo pipefail
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd)
out=${1:?usage: backup.sh OUT_DIR}
: "${DB_URL:?DB_URL is not set}" "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
SB=${SUPABASE_BIN:-supabase}
mkdir -p "$out"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

$SB db dump --db-url "$DB_URL" --role-only -f "$work/roles.sql"
$SB db dump --db-url "$DB_URL" -f "$work/schema.sql"
$SB db dump --db-url "$DB_URL" --data-only --use-copy -f "$work/data.raw.sql"
# Drop empty tables' blocks: they hold nothing, and some are Supabase system tables a restore may not write to.
awk '/^COPY /{hold=$0; inb=1; n=0; next}
     inb && /^\\\.$/{if (n) print buf $0; else skipped++; inb=0; buf=""; next}
     inb{if (!n) buf=hold "\n"; buf=buf $0 "\n"; n++; next}
     {print}' "$work/data.raw.sql" > "$work/data.sql"
rm "$work/data.raw.sql"

# What the file holds, table by table (COPY blocks: one line per row, rows with line breaks are escaped).
awk '/^COPY /{t=$2; gsub(/"/, "", t); n=0; inb=1; next}
     inb && /^\\\.$/{print t "\t" n; inb=0; next}
     inb{n++}' "$work/data.sql" | sort > "$work/rows.tsv"
# The live database right after, as a sanity check, and its shape.
psql "$DB_URL" -X -q -At -F $'\t' -f "$here/count_rows.sql" | sort > "$work/live.tsv"
psql "$DB_URL" -X -q -At -F $'\t' -f "$here/shape.sql" > "$work/shape.tsv"
psql "$DB_URL" -X -q -At -f "$here/extras.sql" > "$work/extras.sql"
# Scheduled jobs live outside the dump; keep them as statements a recovery can replay.
psql "$DB_URL" -X -q -At -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) from cron.job order by jobid" > "$work/cron.sql"
date -u +%FT%TZ > "$work/taken_at"

tables=$(wc -l < "$work/rows.tsv"); rows=$(awk -F'\t' '{s+=$2} END{print s+0}' "$work/rows.tsv")
[ "$tables" -ge "${MIN_TABLES:-20}" ] && [ "$rows" -ge "${MIN_ROWS:-100}" ] || { echo "backup looks empty ($tables tables, $rows rows)"; exit 1; }

file="$out/muhra-db-$(date -u +%F).tar.gz.gpg"
tar -C "$work" -czf - . | gpg --batch --yes --pinentry-mode loopback --passphrase-fd 3 \
  --symmetric --cipher-algo AES256 -o "$file" 3<<<"$BACKUP_PASSPHRASE"
echo "database backup: $tables tables, $rows rows, $(du -h "$file" | cut -f1) encrypted -> $(basename "$file")"
