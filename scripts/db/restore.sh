#!/usr/bin/env bash
# Restore a Muhra HQ backup into an empty Supabase database, then prove nothing was lost.
#   BACKUP_PASSPHRASE=...  TARGET_URL=postgresql://...  scripts/db/restore.sh muhra-db-DATE.tar.gz.gpg
# The target must be a fresh Supabase database (a new project, or `supabase start` on a computer).
# Scheduled jobs are left out so a copy never posts, notifies or syncs by itself.
# For a real recovery into a new production project, set KEEP_CRON=1 to bring them back.
# STRUCTURE_ONLY=1 restores the structure without any rows (for a dev copy with sample data).
set -euo pipefail
export LC_ALL=C
here=$(cd "$(dirname "$0")" && pwd)
file=${1:?usage: restore.sh BACKUP_FILE}
: "${TARGET_URL:?TARGET_URL is not set}" "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 -d "$file" 3<<<"$BACKUP_PASSPHRASE" | tar -C "$work" -xzf -
echo "backup taken $(cat "$work/taken_at")"

args=(-X -q --single-transaction -v ON_ERROR_STOP=1 -f "$work/roles.sql" -f "$work/schema.sql" -f "$work/extras.sql")
if [ "${STRUCTURE_ONLY:-0}" != 1 ]; then
  args+=(-c 'SET session_replication_role = replica' -f "$work/data.sql")
fi
# Scheduled jobs are not in the dump; they come back only when asked for.
[ "${KEEP_CRON:-0}" = 1 ] && args+=(-f "$work/cron.sql")
psql "$TARGET_URL" "${args[@]}" > "$work/restore.log" 2>&1 || {
  # Public run logs: quoted values are blanked so no data can leak into them.
  grep -m5 -E 'ERROR|FATAL' "$work/restore.log" | sed -E 's/"[^"]*"/"…"/g; s/\([^)]*\)=\([^)]*\)/(…)/g' | cut -c1-200
  echo "restore failed, nothing was kept (one transaction)"; exit 1; }
[ "${STRUCTURE_ONLY:-0}" = 1 ] && { echo "structure restored (no rows)"; exit 0; }

# 1) Every table holds exactly the rows the backup file holds.
psql "$TARGET_URL" -X -q -At -F $'\t' -f "$here/count_rows.sql" | sort > "$work/after.tsv"
bad=$(join -t $'\t' -a1 -e MISSING -o 0,1.2,2.2 "$work/rows.tsv" "$work/after.tsv" | awk -F'\t' '$2 != $3 {print $1 " (backup " $2 ", restored " $3 ")"}')
[ -z "$bad" ] || { echo "row counts differ:"; echo "$bad"; exit 1; }
# 2) The structure matches the original: tables, rules, triggers, functions, links, logins.
psql "$TARGET_URL" -X -q -At -F $'\t' -f "$here/shape.sql" > "$work/shape_after.tsv"
diff <(sort "$work/shape.tsv") <(sort "$work/shape_after.tsv") > "$work/shape.diff" || {
  echo "structure differs (original < > restored):"; cat "$work/shape.diff"; exit 1; }
# 3) The backup is close to the live database at the time (writes during the dump explain small gaps).
drift=$(join -t $'\t' "$work/rows.tsv" "$work/live.tsv" | awk -F'\t' '{d=$3-$2; if (d<0) d=-d; if (d > 50 && d > $3*0.05) print $1 " (backup " $2 ", live " $3 ")"}')
[ -z "$drift" ] || { echo "warning, backup far from live counts:"; echo "$drift"; }
tables=$(wc -l < "$work/rows.tsv"); rows=$(awk -F'\t' '{s+=$2} END{print s+0}' "$work/rows.tsv")
echo "restore check passed: $tables tables, $rows rows, structure identical ($(tr '\t\n' '= ' < "$work/shape.tsv"))"
