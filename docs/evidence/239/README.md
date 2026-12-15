# Evidence for #239, phase 1

Aggregated output of `npm run loadtest -- --analyze` for the phase 1 re-measure
of the I/O plan (`docs/architecture.md`, *Free-tier budget*). Per-player means by
phase and function, from the dev deployment's own function log (`usageStats`).
No raw log and no account email is kept; the run file and the log capture were
scratch (`docs/load-test.md`).

| File | Run | Command |
|---|---|---|
| `phase1-analysis.txt` | 12 players, 10 sessions, batches of 25 (one batch per 20-answer session), one at a time | `npm run loadtest -- --players 12 --sessions 10 --concurrency 1 --keep --out run.json`, then `--analyze logs.jsonl --run run.json --answer-bytes 669 --account-bytes 19650` |

Same procedure and sizes as run 3 in [`../103/`](../103/README.md), the baseline.
The storage figures (`--answer-bytes`, `--account-bytes`) are run 3's: phase 1
does not change what is stored per answer or per account (`questionKeys` is one
170-byte row per question, not per player).

## What was deployed

- Branch `wp2/239-phase1-io`, deployed to `careful-salmon-552` with
  `npx convex dev --once` at **2026-12-12 19:33 UTC**, redeployed unchanged at
  19:35:23 UTC, with `questionKeys` filled by `npx tsx scripts/publish.mts`
  (1,294 keys, `questions:keysDrift` 0 / 0) at 19:34 UTC.
- The `function-spec` of the deployment was identical before (19:35:23 UTC) and
  after the run (sha256 `420d091b…`), so no other deploy landed during it.
- The run: 19:35:38 to 19:40:41 UTC. 2,400 recorded, no failed or retried batch.
- Baseline run 3 ran at `4b7fcd7` (before #245, the 16 histogram shards).
- The script's launch models the app: the first launch reads no stats, the
  second reads `progress:doneIds` once, and from the third `myStats` says the
  count is the one the player's own drains kept current, so the read is skipped
  (`scripts/loadtest.mts`, the app's `doneSync.ts`).

## How each claim reads from it

All figures are per player, in KB of database I/O (read + written), from the
`s<N>-*` rows of `phase1-analysis.txt` and its *Per player* table.

- **Session 1 / 5 / 10: 38.3 / 76.2 / 91.1 KB**, against 57.0 / 136.8 / 174.8 KB
  in run 3: −33%, −44%, −48%.
- **Session 10 by phase**: launch 1.5 KB (the `doneIds` read, 12.1 KB in run 3,
  is gone), play 70.5 KB (`answers:submitBatch` 38.1 read + 32.4 written, one call;
  run 3: 147.1 KB in two), profile 19.1 KB (`progress:profile` 12.1,
  `stats:distribution` 5.9, `myStats` 1.1).
- **`stats:distribution` got more expensive, by design of #245**: 18 documents
  and 5.9 KB, where run 3 read 3 documents and 1.5 KB. It reads the 16 histogram
  shards and the control row. It is +4.4 KB a profile open, and why the measured
  91 KB is above the 85 KB the proposal modelled.
- **A 10-session month per player**: 98.9 calls (116 in run 3) and 747.8 KB
  (sign-up 2.6 + sessions 745.2), against 1,320.8 KB. The monthly scenarios are
  the script's own (*A month at free-tier limits*): normal 230 MB (23%), viral
  2,297 MB (230%) of the 1 GB of I/O.
- **Calls match the log.** The *Calls this script made* table agrees within the
  auth library's own calls (sign-up is 1 call of ours and 3 logged) and the
  occasional `GET /.well-known/*`. Two profile phases (`s6`, `s7`) logged 7 and 8
  more than ours: traffic on the shared deployment that is not ours, a rounding
  error against 48 calls each, and it is in the totals.
