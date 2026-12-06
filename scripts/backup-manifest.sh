#!/usr/bin/env bash
# Print the row count per table in a Convex snapshot export, one "table count"
# line each, sorted by table name. Component tables show as "<component>/<table>".
#   scripts/backup-manifest.sh path/to/snapshot_*.zip
# This is the manifest the restore drill compares against (docs/backups.md).
# It reads the zip only: no network, no Convex login, no deployment named.
set -euo pipefail
zip="${1:?path to a snapshot .zip}"
[ -f "$zip" ] || { echo "not a file: $zip" >&2; exit 1; }
command -v unzip >/dev/null || { echo "unzip is required" >&2; exit 1; }

unzip -Z1 "$zip" | grep -E '(^|/)documents\.jsonl$' | LC_ALL=C sort | while IFS= read -r entry; do
  table="${entry%/documents.jsonl}"
  [ "$table" = "documents.jsonl" ] && continue
  # grep -c exits 1 on zero matches; count blank-free lines and ignore that status.
  count=$(unzip -p "$zip" "$entry" | grep -c . || true)
  printf '%s %s\n' "$table" "$count"
done
