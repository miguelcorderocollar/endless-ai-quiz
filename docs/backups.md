# Backups and restore (#102)

A push to `main` deploys production and there is no data rollback. `userStats`
holds every ranking and `answerEvents` holds the history behind it, so losing
either is the failure this page exists for. Convex backups cover table data
only; code is in git and environment variables are separate (see below).

Deployments: dev `careful-salmon-552`, production `moonlit-blackbird-812`
(`docs/deployment.md`). Every command here names the deployment it acts on with
`--deployment <name>`. Do not use `--prod`: it resolves from the project in the
current directory and fails without a `.env.local`, which fresh worktrees lack.

## What the free plan gives (checked 2026-12-06)

Sources: [Backup & Restore](https://docs.convex.dev/database/backup-restore),
[Data Export](https://docs.convex.dev/database/import-export/export),
[Data Import](https://docs.convex.dev/database/import-export/import),
[`convex export`](https://docs.convex.dev/cli/reference/export).

| Option | Free plan | Notes |
| --- | --- | --- |
| Dashboard **Backup Now** | Yes | Kept 7 days, at most **two per deployment** on Free/Starter. Restorable from the dashboard, including from another deployment on the team. |
| **Periodic** (daily/weekly) dashboard backups | **No, Pro only** | Hence the GitHub Action below. |
| `npx convex export --path <dir>` | Yes | Same ZIP as a dashboard backup, downloaded. Works for any deployment you can log in to. Whether a CLI export counts toward the two-backup cap is not documented; it does not matter, because the durable copy is the workflow artifact. |
| `npx convex import [--replace] <zip>` | Yes (beta) | Keeps `_id` and `_creationTime`, so references survive. Replaces only tables present in the ZIP. 16 MiB per decompressed line, 1 MiB per document. |
| Point-in-time recovery | No | Out of scope (#102). |

Backups cost database bandwidth (free tier: 1 GB/month data egress,
0.5 GB storage). The production export is about 0.3 MB today.

What a backup does **not** contain: code and `schema.ts` (git), pending
scheduled functions, and environment variables. The deployment has four:
`ADMIN_EMAILS`, `SITE_URL`, `JWT_PRIVATE_KEY` and `JWKS`. Losing the last two
does not lose data but signs every user out until new keys are generated; keep
the current values in the owner's password manager. This app uses no file
storage, so `--include-file-storage` is not needed.

## The scheduled backup

`.github/workflows/backup.yml` runs **Sundays 03:23 UTC** and on manual dispatch
(Actions → *Convex production backup* → Run workflow). It runs
`scripts/backup-prod.sh`, which:

1. exports production with `npx convex export`, and refuses to continue unless
   the CLI's dashboard link names `moonlit-blackbird-812` (a dev key can never be
   filed as a production backup);
2. fails if `users`, `userStats`, `answerEvents` or `questions` is missing, or
   `questions` is empty;
3. **encrypts** the ZIP to the owner's GPG public key and discards the plaintext;
4. uploads the `.gpg` file plus a row-count manifest as an artifact kept
   **14 days** (so two backups exist at any time).

It never runs on `pull_request`, so forks cannot reach the secrets, and it is
**inert until the secrets exist**: with no deploy key it succeeds with a notice
and uploads nothing; with a deploy key but no GPG key it fails rather than
upload plaintext.

### Why encrypted: the repository is public

The repo is public, and workflow artifacts on a public repo can be downloaded
by any signed-in GitHub user. The export contains user emails (`users`,
`authAccounts`) and session tokens (`authSessions`, `authRefreshTokens`). So the
artifact is only ever ciphertext. Only the owner holds the private key, and the
runner holds just the public one. The manifest (table names and row counts) is
uploaded unencrypted and carries no user data.

Who can read what: anyone can download the artifact, and only the holder of the
private key can open it. Treat the private key as the backup's real access
control.

### Owner setup (one-time, needs the owner's accounts)

1. **GPG key pair**, on the owner's machine:
   ```bash
   gpg --quick-generate-key "endless-ai-backup" rsa4096 encr never   # set a passphrase
   gpg --armor --export endless-ai-backup                 # the PUBLIC key
   gpg --armor --export-secret-keys endless-ai-backup     # the PRIVATE key
   ```
   Store the private key and its passphrase in the password manager. Never put
   either in the repo or in GitHub.
2. **Production deploy key.** Convex dashboard → `moonlit-blackbird-812` →
   Settings → General → *Generate Production Deploy Key*. Give it its own name
   (for example `github-backup`); do not reuse the one in Vercel. Prefer scoping
   it to `deployment:backups:create`, `deployment:backups:download` and
   `deployment:data:view` rather than `deployment:deploy`
   ([role actions](https://docs.convex.dev/team-management/role-actions)). If the
   first run fails with a permission error, the export needs a broader scope, so
   widen it; do not reach for a full key first. Whether a scoped key can drive
   `npx convex export` was not testable without one, so the first dispatched run
   is the check.
3. **Repository secrets** (Settings → Secrets and variables → Actions):

   | Secret | Value |
   | --- | --- |
   | `CONVEX_BACKUP_DEPLOY_KEY` | the production deploy key from step 2 |
   | `BACKUP_GPG_PUBLIC_KEY` | the armored public key from step 1 |

4. Dispatch the workflow once, confirm the artifact exists, then run the drill
   below with it.

The deploy key lives only in that GitHub secret (and Convex's dashboard, where
it can be revoked). It must never be added to `verify.yml`, which runs on pull
requests (`docs/deployment.md` → GitHub verification gate).

### If a run fails

GitHub emails the repo owner when a scheduled run fails. A green run with a
"Backup skipped" notice means the secrets are not set. Check the Actions tab
after the first Sunday, and again if the repo goes quiet: GitHub disables
scheduled workflows on repositories with no activity for 60 days.

## Recovery objectives

| | Value | Basis |
| --- | --- | --- |
| **RPO** | up to 7 days | weekly schedule. Before any risky change (schema change, bulk edit), take a manual export (below) to cut it to zero. |
| **RTO** | under an hour, mostly human time | The dev drill imported 2,244 documents in 8 seconds. The rest is decrypting, naming the target and redeploying code and env vars. |

Answers recorded after the last backup are lost on a restore. The offline
outbox on each phone replays recent unsent answers, but answers the server
already accepted do not come back.

## Manual backup (before risky changes)

```bash
umask 077; mkdir -p /tmp/convex-backups     # never inside the repo
npx convex export --deployment moonlit-blackbird-812 --path /tmp/convex-backups
scripts/backup-manifest.sh /tmp/convex-backups/snapshot_*.zip   # row counts
```

The ZIP holds emails and tokens in plaintext. Keep it outside the repo, and
delete it when done (`shred -u` or `rm`). To keep it, encrypt it first:
`gpg --encrypt --recipient endless-ai-backup <zip>`.

## Restore

**Rule: restore into dev (`careful-salmon-552`) to rehearse. Restoring into
production (`moonlit-blackbird-812`) needs a written reason (an incident or a
data-loss note on an issue) and is never part of a drill.** Restore is
destructive: `--replace` deletes every existing document in each table the ZIP
contains before importing.

1. Get the ZIP: download the artifact from the workflow run, then
   `gpg --decrypt snapshot_*.zip.gpg > snapshot.zip` (outside the repo).
2. Record the target's **before** counts. `convex data` errors on a very large
   `--limit` (2000 worked, 100000 did not), so for big tables export the target and use the manifest:
   `npx convex export --deployment <target> --path <dir>` then
   `scripts/backup-manifest.sh <dir>/snapshot_*.zip`. **That export is also the
   way back if the restore was wrong. Do not skip it.**
3. Restore, naming the target:
   ```bash
   npx convex import --deployment careful-salmon-552 --replace -y snapshot.zip
   ```
   `--replace` touches only the tables in the ZIP. `--replace-all` also deletes
   tables that are not in it; avoid it.
4. Compare. Take a fresh export of the target and diff the manifests:
   ```bash
   diff <(scripts/backup-manifest.sh after.zip) <(scripts/backup-manifest.sh snapshot.zip)
   ```
   An empty diff means every table matches. `_id`s are preserved, so spot-check
   with `npx convex data userStats --deployment <target> --limit 5`.
5. For **production** only: after the data, redeploy known-good code (push `main`
   or `npx convex deploy`), restore any lost env vars with
   `npx convex env set --deployment moonlit-blackbird-812`, and republish the
   bank (`npx tsx scripts/publish.mts --prod`) if `questions` came from an older
   backup. Streaming integrations need resetting after an import; none exist.

## Rehearsal record (2026-12-06, dev `careful-salmon-552`)

Run from a worktree, with the CLI logged in as the owner. ZIPs lived under
`/tmp`, never in the repo, and were deleted afterwards.

1. Exported dev (`snapshot_careful-salmon-552_1796581193200970219.zip`) and
   exported production read-only (`moonlit-blackbird-812`, 0.3 MB; 1,035
   questions, 3 users, 3 `userStats`, 218 `answerEvents`) to prove the CLI login
   can read it. The production ZIP was **not** restored anywhere: importing it
   into dev would copy real user emails into a second environment.
2. Simulated the loss that matters by emptying `userStats` on dev only
   (`npx convex import --deployment careful-salmon-552 --replace --table userStats empty.jsonl`):
   19 rows → 0.
3. Restored the dev export: `npx convex import --deployment careful-salmon-552 --replace -y <zip>`
   → "Added 2244 documents", 8 s.
4. Compared row counts. `before` is dev before the wipe, `after` is dev after
   the restore (both read with `npx convex data <table> --deployment careful-salmon-552`):

   | Table | Export manifest | Dev before | Dev after |
   | --- | ---: | ---: | ---: |
   | `answerEvents` | 1030 | 1030 | 1030 |
   | `authAccounts` | 21 | 21 | 21 |
   | `authRateLimits` | 0 | 0 | 0 |
   | `authRefreshTokens` | 89 | 89 | 89 |
   | `authSessions` | 29 | 29 | 29 |
   | `authVerificationCodes` | 0 | 0 | 0 |
   | `authVerifiers` | 0 | 0 | 0 |
   | `contentVersions` | 0 | 0 | 0 |
   | `questionSnapshots` | 0 | 0 | 0 |
   | `questions` | 1035 | 1035 | 1035 |
   | `userStats` | 19 | 19 (0 after the wipe) | 19 |
   | `users` | 21 | 21 | 21 |

   The 19 `userStats` `_id`s were identical before and after, and a second
   export of dev after the restore produced the same manifest as the first.
5. Tested `scripts/backup-prod.sh` locally against a stub CLI and a throwaway
   GPG key: it is inert without a key, refuses a missing recipient, refuses an
   export from the wrong deployment, and otherwise yields only a `.gpg` that
   decrypts to a byte-identical ZIP.

Still unproven until the owner sets the secrets: a real workflow run, and
whether a scoped deploy key may export (see *Owner setup*). Run the drill again
from a real artifact once it exists.
