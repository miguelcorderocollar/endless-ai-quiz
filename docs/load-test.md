# Load test: what a signed-in player costs (#103)

`scripts/loadtest.mts` plays throwaway accounts through the app's own Convex
calls on the **dev** deployment and joins what it did to the deployment's
function log, so the free-tier budget in `docs/architecture.md` is a measurement
and not an estimate. This page is the procedure and the limits of the method.
The results are in the architecture doc's *Free-tier budget* section; the
dated runs are in [Measured runs](#measured-runs) below, and the aggregated
output behind each claim is committed in [`evidence/103/`](evidence/103/README.md).

## Safety

- **Dev only.** The target must be `careful-salmon-552` (or a local backend).
  Production (`moonlit-blackbird-812`) is refused by name, any other
  deployment is refused too, and there is no flag to override either. A
  `CONVEX_URL` in the environment is checked the same way as `--url`.
  `src/lib/content/loadtest.test.ts` drives the refusal through `main(argv)`.
- **Small on purpose.** At most 50 players, 20 by default. Sign-ups are limited
  to 100 an hour for the whole deployment (`signUpGlobal` in
  `convex/rateLimits.ts`), and dev is shared: a run is about 1,000 mutations
  and 500 queries, a rounding error on the free tier, but it is the real tier.
- **Throwaway accounts.** `loadtest-<run>-<n>@example.invalid`, password
  committed in the script (the accounts live for minutes on a dev deployment).
  The script deletes each one through `users:deleteAccount`, the cascade a
  player's own "delete account" runs, unless you pass `--keep`.
  `--cleanup run.json` deletes a kept run's accounts later. If the run file is
  lost, `npx convex run seed:cleanupSeed '{"domain":"@example.invalid"}'
  --deployment careful-salmon-552` deletes every account on that domain through
  the same cascade. Confirm afterwards with
  `npx convex data users --deployment careful-salmon-552 | grep example.invalid`.
- Others deploy to dev. Do not `npx convex dev` from a branch to run this: the
  script measures whatever is deployed. Record what that was (below).

## Procedure

```bash
S=$(mktemp -d)                     # keep captures out of the repo
# 1. What is deployed. The functions the test calls, so a later redeploy is visible.
npx convex function-spec --deployment careful-salmon-552 > $S/spec.json

# 2. Stream the function log for the length of the run, in the background.
#    `timeout` ends it; stop only this process if you stop it earlier.
timeout 1500 npx convex logs --deployment careful-salmon-552 --jsonl --success > $S/logs.jsonl &

# 3. The run. --concurrency 1 keeps players from colliding on shared documents
#    (see "What the run found"); --keep leaves the accounts for the storage step.
npx tsx scripts/loadtest.mts --players 20 --sessions 5 --concurrency 1 --keep --out $S/run.json

# 4. Storage, before the accounts go: rows of the new accounts, bytes per row.
#    (the recipe is below)

# 5. Delete the accounts, then analyse.
npx tsx scripts/loadtest.mts --cleanup $S/run.json
npx tsx scripts/loadtest.mts --analyze $S/logs.jsonl --run $S/run.json \
  --answer-bytes <B per stored answer> --account-bytes <B per account>
```

Captures and run files are scratch: keep them outside the repo (`$S` above;
the repo's `.gitignore` also covers `run*.json` and `logs*.jsonl` at its root),
and commit only the aggregated `--analyze` output, as in `evidence/103/`.

The run is split into phases with a 4 s idle gap between them: `signup`, then
per session `sN-launch` (what the app sends when it starts: `ensureProfile`,
`me`, `claimProgress`, `myStats`, `progress:doneIds`), `sN-play` (20 answers in
one batch of 20, `SUBMIT_BATCH_MAX` is 25; `--batch-size 10` reproduces runs 1-3) and `sN-profile` (the four
queries `useProfileData` makes: `users:me`, `answers:myStats`,
`progress:profile`, `stats:distribution`). `--analyze` assigns every logged
execution to the phase whose window holds its timestamp.

## How it measures

Each entry of `convex logs --jsonl --success` carries the execution's own
`usageStats`: `databaseIoReadBytes`, `databaseIoWriteBytes`,
`databaseReadDocuments`, `databaseWriteDocuments`, `databaseWriteIndexRows` and
more. That is the accounting the dashboard bills from, per execution, so it
needs no dashboard.

- **Function calls** are the executions the log records in the phase: queries,
  mutations, actions, HTTP actions and the auth library's internal mutations,
  retries included. The script also prints the calls it made itself, so the
  two can be compared.
- **Database I/O** is `databaseIoReadBytes + databaseIoWriteBytes` summed over
  those executions. Convex's meter is "document and index data transferred
  between Convex functions and the underlying database"; the log does not say
  how a written index row is weighed, so treat the written side as a lower
  bound until the dashboard confirms it.
- **Units.** Limits are taken as decimal (1 GB = 10^9 B); `KB` in the
  per-session tables is 1,024 B and `MB` in the monthly totals 10^6 B. The
  pricing page does not say whether its GB is 10^9 or 2^30 B; if it is 2^30,
  every I/O and storage percentage here is up to 7% too high.
- **Storage** is measured from the rows themselves, with
  `npx convex data <table> --format jsonLines` (newest rows first, filtered to
  the run's user ids). Per row, the document is its compact JSON; each index
  entry is estimated as the indexed values plus 40 B for the document id and
  creation time. The pricing page says each index is priced as another copy of
  the table, so this is not an upper bound: confirm with the dashboard.

## What it does not cover

- Reactive re-runs. The profile is mounted after play, not during it, so no
  subscription re-fires when a batch lands. A player who keeps the profile or
  the categories screen open while answering would add re-runs.
- Token refresh (an `auth:signIn` action about hourly per active device).
- The sync of a second device, the leaderboard and groups (not built).
- A population. The profile's distribution reads one histogram document, so it
  does not grow with the player count; `--players` is not a population test.
- The rate limiter component. Its executions do not appear in the stream.

## Needs the owner's dashboard (pending)

The dashboard is not reachable from here. To close the loop, take screenshots of
the dev deployment's **Usage** (or project **Team usage**) page before and
after a run of exactly `--players 20 --sessions 5` and compare the deltas
(function calls, database bandwidth, database storage) with the script's
totals for the same run. A clean comparison needs no other agent running
against dev; the first run on 2026-12-12 shares the deployment with other work.

## Measured runs

2026-12-12, dev `careful-salmon-552`, repo at `4b7fcd7` (#237 merged), scratch
captures not kept. The deployed code was not changed by this work. What was
deployed: the `function-spec` of the dev deployment was identical before and
after (sha256 `e4a79fdf…`), it contained `progress:profile` and
`stats:distribution` (so #237's reads), and the profile queries read 1 to 3
documents, which `answers:myRecent`-style event scans on the previous main would
not. Dev also carries leftover `probe64:*` functions from the #64 work, which
this test never calls.

| Run | Players | Sessions | Batch | Concurrency | Result |
|---|---:|---:|---:|---:|---|
| 1 | 20 | 3 | 10 | 5 | 1,200 recorded, 3 batches failed after retries; contention, see below. Old script phases, not used for the table |
| 2 | 20 | 5 | 10 | 1 | 2,000 recorded, no failure |
| 3 | 12 | 10 | 10 | 1 | 2,400 recorded, no failure: **the numbers in the budget table** |
| 4 | 12 | 5 | 20 | 1 | 1,200 recorded; sessions 1–4 compared with run 2 (session 5 includes the deletion cascade, fixed since by a gap before cleanup) |
| 5 | 12 | 10 | 25 (one per session) | 1 | 2,400 recorded, no failure: **phase 1 of #239**, on `wp2/239-phase1-io` (19:33 UTC, 2026-12-12); aggregated output in [`evidence/239/`](evidence/239/README.md). Session 10 is 91 KB against run 3's 175 KB |

Runs 2 and 3 agree to within 3% per session (57.9 and 57.0 KB for session 1,
135.3 and 136.8 KB for session 5). The calls the script made match the log's
executions within the auth library's own calls: sign-up is 1 call of ours and 3
logged (`auth:signIn`, two `auth:store`), a session is 11.3 logged for 11 sent
plus an occasional `GET /.well-known/*` for the token's keys.

Run 3, per player, calls and database I/O (read + written):

| Session | Calls | I/O KB | | Session | Calls | I/O KB |
|---|---:|---:|---|---|---:|---:|
| sign-up | 3.0 | 2.6 | | 6 | 11.3 | 142.3 |
| 1 | 11.3 | 57.0 | | 7 | 11.3 | 149.4 |
| 2 | 11.3 | 91.5 | | 8 | 11.3 | 159.4 |
| 3 | 11.3 | 117.6 | | 9 | 11.3 | 162.4 |
| 4 | 11.3 | 127.0 | | 10 | 11.3 | 174.8 |
| 5 | 11.3 | 136.8 | | | | |

Deleting a 100-answer account through the cascade (run 2, 20 accounts) cost 13
calls and 114 KB of I/O each (nine `continueDeletion` batches of 100 rows).
That is not part of a session, but a real "delete my account" pays it.

Storage, run 3, from `npx convex data` over the 12 accounts' rows (200 answers
each): `answerEvents` 361.8 B a row plus an estimated 307.0 B of index entries
(669 B); `userProgress` 17,024 B plus 74 B; `userStats` 964 B; `users` 200 B;
`authAccounts` 374 B; `authSessions` 152 B; `authRefreshTokens` 155 B, each with
its estimated index entries. 19.6 KB an account, 669 B an answer.

## What the run found

- **I/O is the first meter, and it is the rollup.** `submitBatch` is 84% of a
  session's I/O at session 10. See #239.
- **Storage** is 669 B an answer, and it **accumulates**: the viral month adds
  92% of the tier and a second one would reach 184%; the normal scenario adds
  9% a month and fills the tier in about 11. See #240.
- **Sign-up is serial** whatever `--concurrency` is (#239). Every sign-up charges
  the one `signUpGlobal` rate-limit document, so five at once conflicted on it and
  the loser failed. The play, launch, profile and cleanup phases still use
  `--concurrency`.
- **The launch follows the app's done-list rule.** The first launch finds no
  stats, the second reads `progress:doneIds` once, and from the third `myStats`
  matches the count the player's own drains kept current, so the read is skipped,
  as in `apps/mobile/src/lib/doneSync.ts`. A run of two sessions or fewer
  therefore reads the done list at every launch.
- **Concurrent batches collided** on the one `ratingHistogram` document (fixed
  by #241's 16 shards, #245): run 1
  made 123 `submitBatch` calls (120, plus 3 of the script's own retries) and
  the log recorded 204 executions, 81 of them retried by the server, and 3
  calls failed. One player at a time causes none. See #241.
  The script retries a failed batch (up to 6 times) as the outbox would, and
  prints each failure as `failed_occ` or `failed_error` in its results.
- The month figures for calls and I/O reset every month; **storage does not**.
  `--analyze` prints what a month adds and, below it, the percentage after
  month 2 and the months to fill with nothing pruned.
- The numbers are a **ceiling for a month of new accounts**. A returning
  account pays no sign-up, and the 10th session costs more than the 2nd, so a
  cohort that arrived last month costs more per session than the table's average.
