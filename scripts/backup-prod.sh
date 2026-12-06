#!/usr/bin/env bash
# Take an encrypted snapshot of the PRODUCTION Convex deployment (issue #102).
#   scripts/backup-prod.sh <output-dir>
# Run by .github/workflows/backup.yml. Reads two secrets from the environment:
#   CONVEX_DEPLOY_KEY      production deploy key; selects the deployment, never printed
#   BACKUP_GPG_PUBLIC_KEY  ASCII-armored GPG public key; the zip is encrypted to it
# The repository is public, so a workflow artifact is downloadable by anyone and
# the snapshot holds user emails: this script never writes an unencrypted zip to
# <output-dir>, and refuses to run without a recipient key. The private half
# stays with the owner (docs/backups.md).
#
# Inert on purpose: with no deploy key it prints a notice and exits 0, so the
# workflow can ship before the owner sets the secrets.
#
# Test hooks, not for production use: BACKUP_DEPLOYMENT (expected deployment
# name) and BACKUP_CONVEX_CMD (replaces `npx convex`).
set -euo pipefail

out="${1:?output directory}"
expected="${BACKUP_DEPLOYMENT:-moonlit-blackbird-812}"
convex="${BACKUP_CONVEX_CMD:-npx convex}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -z "${CONVEX_DEPLOY_KEY:-}" ]; then
  echo "::notice title=Backup skipped::CONVEX_BACKUP_DEPLOY_KEY is not set, so no backup was taken. See docs/backups.md (owner setup)."
  exit 0
fi
if [ -z "${BACKUP_GPG_PUBLIC_KEY:-}" ]; then
  echo "::error title=Backup refused::BACKUP_GPG_PUBLIC_KEY is not set. The repository is public, so an unencrypted snapshot (it holds user emails) must never become an artifact. See docs/backups.md."
  exit 1
fi

umask 077
work="$(mktemp -d)"
gnupg="$(mktemp -d)"
trap 'rm -rf "$work" "$gnupg"' EXIT
mkdir -p "$out"

# 1. Export. The key picks the deployment; the CLI prints its dashboard link,
#    which names it, so a key for the wrong deployment fails here instead of
#    being filed as a production backup.
mkdir "$work/export"
$convex export --path "$work/export" 2>&1 | tee "$work/export.log"
if ! grep -q "/d/$expected/" "$work/export.log"; then
  echo "::error title=Backup refused::the export did not come from $expected. Check that CONVEX_BACKUP_DEPLOY_KEY is the production key."
  exit 1
fi
zip="$(ls "$work"/export/snapshot_*.zip 2>/dev/null | head -n 1 || true)"
[ -n "$zip" ] && [ -s "$zip" ] || { echo "::error title=Backup failed::no snapshot zip was downloaded"; exit 1; }

# 2. Sanity: a backup that has lost the tables that matter is not a backup.
manifest="$work/manifest.txt"
"$here/backup-manifest.sh" "$zip" > "$manifest"
for table in users userStats questions answerEvents; do
  grep -q "^$table " "$manifest" || { echo "::error title=Backup failed::table $table is missing from the snapshot"; exit 1; }
done
awk '$1=="questions" && $2>0 {ok=1} END {exit !ok}' "$manifest" \
  || { echo "::error title=Backup failed::the questions table is empty"; exit 1; }

# 3. Encrypt to the owner's public key, with a throwaway keyring.
printf '%s\n' "$BACKUP_GPG_PUBLIC_KEY" | gpg --homedir "$gnupg" --batch --quiet --import
fpr="$(gpg --homedir "$gnupg" --batch --with-colons --list-keys | awk -F: '/^fpr/ {print $10; exit}')"
[ -n "$fpr" ] || { echo "::error title=Backup refused::BACKUP_GPG_PUBLIC_KEY holds no usable key"; exit 1; }
name="$(basename "$zip")"
gpg --homedir "$gnupg" --batch --quiet --yes --trust-model always \
  --recipient "$fpr" --output "$out/$name.gpg" --encrypt "$zip"
[ -s "$out/$name.gpg" ] || { echo "::error title=Backup failed::encryption produced no file"; exit 1; }
cp "$manifest" "$out/${name%.zip}.manifest.txt"

echo "Backup of $expected ready in $out:"
ls -l "$out"
echo "Row counts:"
cat "$manifest"
