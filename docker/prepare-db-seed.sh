#!/usr/bin/env bash
set -euo pipefail

BACKUP_SQL="${1:?Usage: prepare-db-seed.sh /path/to/backup.sql [output.sql]}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_SQL="${2:-$SCRIPT_DIR/db-init/01-rosterdb_prod.sql}"

mkdir -p "$(dirname "$OUT_SQL")"

echo "Extracting rosterdb_prod schema and data from $BACKUP_SQL -> $OUT_SQL ..."
# Keep the dump preamble (lines 1-18) plus ONLY the rosterdb_prod database section
# so MySQL container system tables (`mysql` schema) are never overwritten.
{
  head -n 18 "$BACKUP_SQL"
  awk '
    /^-- Current Database: `rosterdb_prod`/ { in_target = 1 }
    in_target && /^-- Current Database: `/ && !/^-- Current Database: `rosterdb_prod`/ { in_target = 0 }
    in_target { print }
  ' "$BACKUP_SQL"
} > "$OUT_SQL"

ls -lh "$OUT_SQL"
