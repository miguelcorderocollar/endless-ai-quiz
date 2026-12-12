# Evidence for #103

Aggregated output of `npm run loadtest -- --analyze` for the runs behind the
numbers in `docs/architecture.md` (*Free-tier budget*) and `docs/load-test.md`.
Each file is per-player means by phase and function, taken from the dev
deployment's own function log (`usageStats`). No raw logs and no account
emails are kept; a run file and log capture are scratch (`docs/load-test.md`).

| File | Run | Command |
|---|---|---|
| `run3-analysis.txt` | 12 players, 10 sessions, batches of 10, one at a time | `--analyze logs.jsonl --run run.json --answer-bytes 669 --account-bytes 19650` |
| `run3-storage.txt` | storage of that run, by table | `npx convex data <table> --format jsonLines` |
| `run2-analysis.txt` | 20 players, 5 sessions, batches of 10, one at a time | same, `--account-bytes 13970` |
| `run4-analysis.txt` | 12 players, 5 sessions, **batches of 20**, one at a time | same, `--account-bytes 13970` |
| `run1-contention.txt` | 20 players, 3 sessions, 5 at a time | counts only |

## How each claim reads from them

- **"`submitBatch` is 84% of a session's I/O at session 10"** (run 3). In the
  `s10-*` rows: `answers:submitBatch` reads 106.0 KB and writes 41.1 KB
  (147.1 KB); the whole session is 174.8 KB (the *Per player* table):
  147.1 / 174.8 = 84%.
- **"A batch of 20 measured 16–31% less I/O on the first four sessions"**
  (run 4 against run 2, *Per player* tables, session 1 to 4):
  57.9 → 48.5 (−16%), 93.1 → 69.0 (−26%), 118.4 → 81.7 (−31%),
  129.5 → 89.1 (−31%).
  Session 5 of run 4 (115.6 KB) is not comparable: its window caught the
  deletion cascade, because that run deleted its accounts at once. The script
  now waits a gap first. A re-run with the fix was drowned by other traffic on
  the shared dev deployment (the *ours / logged* table showed hundreds of calls
  that were not ours) and is not used.
- **Contention** (`run1-contention.txt`): 123 `submitBatch` calls (120 plus 3
  retries by the script) became 204 executions, 81 retried by the server on
  `ratingHistogram`, and 3 calls failed. Runs 2 to 4 played one at a time and
  had no retries.
- **Calls match the log.** Each analysis ends with a table of the calls the
  script made against the executions the log recorded per phase. In runs 2 to 4
  they agree to within the auth library's own calls (sign-up is 1 call of ours
  and 3 logged) and the occasional `GET /.well-known/*`. A phase where the log
  has far more is other agents' traffic, and the numbers for it are not used.

## Which code was deployed

`npx convex function-spec --deployment careful-salmon-552` was identical before
and after the runs (sha256 `e4a79fdf4ff2bbbd…`), contained `progress:profile`
and `stats:distribution` (#237), and the repo head was `4b7fcd7`.
