# Rollups migration (WP2)

How the per-user rollups from [architecture decision 6](architecture.md#6-per-user-data-store-answers-read-rollups)
reach production without breaking a row or an installed APK. A push to `main`
deploys `convex/` to production (`moonlit-blackbird-812`), and Convex refuses
a schema that does not match the stored data. So every step widens first and
narrows only after the data and the clients have moved.

## The documents (#108)

| Table | Shape | Bound |
|---|---|---|
| `userProgress` | one per user: `doneIds` (public ids answered correctly), `ratingSeries` (`stride`, `pending`, `points`), `recent`, `histogramSlot` | `doneIds` capped at `DONE_IDS_MAX` (5,000), 200 points, 50 recent. Measured in `convex/rollups.test.ts` on rows built through the writers: 29.0 KiB at 2,100 done ids, 58.1 KiB at the cap |
| `ratingHistogram` | one per shard: `buckets` (the bins of `src/lib/quiz/histogram.ts`), `total` | `HISTOGRAM_BINS` numbers |

The helpers live in `convex/lib/rollups.ts`. `recordProgress` folds a batch of
answers into one write and returns the row it wrote, without reading it back;
given the player's new histogram slot, it puts the slot in that same patch
(#239), so a batch writes `userProgress` once whether or not the bin moved.
`moveInHistogram` moves a player between bins on its own (the backfill's route)
and writes nothing when the bin did not change; both go through
`planHistogramMove`, the only source of `histogramSlot` values, so the counts
and the slots cannot drift apart. `removeRollups` runs on progress reset and
account deletion.

- `doneIds` stores public ids (`con-0042`, 8 bytes) rather than
  `Id<"questions">` (32 bytes). With document ids a 2,100-question bank would
  pass 64 KB.
- The real bound on `doneIds` is every id ever issued, not the current bank,
  because ids are never reused. The ceiling is `DONE_IDS_MAX` = 5,000
  (`src/lib/questions/limits.ts`), well under Convex's 8,192-element array
  limit. At the cap the writer stops appending and logs a warning, so a
  long-time player's rollup degrades and their answer never fails.
  `npm run validate` warns at 80% of the ceiling and errors at it
  (`id-ceiling`, `src/lib/content/checks/idCeiling.ts`). It counts the highest
  number issued per prefix, so deleted ids still count. Today that is about
  1,250.
- The rating series halves when it passes 200 points and doubles its stride,
  so the points stay evenly spaced in answers for any career length.
- A player is in the histogram once their stored `userStats.serverAnswered`
  reaches `HISTOGRAM_MIN_ANSWERS` (20). That is the same field and bar as the
  population query it replaces. It is never `serverCountOf`, which falls back
  to `answered` for legacy rows and would admit device-imported totals.
- The histogram has `HISTOGRAM_SHARDS` (16) shard documents (#241; it started
  with one, and a load test of 20 players at 5 a time turned 120 `submitBatch`
  calls into 204 executions and failed 3, all on that one document). A player's
  shard is `shardFor(userId)`: a hash of the user id, so it is stable per
  player and spread evenly, never random per write (a random shard would put
  the same player's count in a different document each move and make the
  decrement depend on the record). Each player's slot (shard and bin) is stored
  on their `userProgress`, and a move always leaves the recorded slot. That
  makes `HISTOGRAM_SHARDS` safe to change at any time without a migration:
  counts are additive over shards, and `readHistogram` sums every shard.
  - A batch whose player stays in the same bin does not read or write any
    shard (`moveInHistogram` compares bins before it touches a document; a read
    alone would make another player's write to that shard a conflict). The shard
    is not part of that comparison, so a player recorded on another shard than
    `shardFor` gives now (everyone counted before #241 is on shard 0) is left
    where they are while their bin holds. On their next bin change they leave
    the recorded shard and enter their own, so shard 0 drains by itself.
  - The backfill's `check` compares bins, not shards, for the same reason.

## Phases

1. **Widen (#108, this change).** Add the two tables. Both are new, so the
   deploy needs nothing from existing rows. No answer path writes them yet.
   Reset and deletion already clean them up, so no row can outlive its owner.
2. **Write (#109, done).** `answers:submitBatch` takes up to
   `SUBMIT_BATCH_MAX` (25) items `{eventId, questionId, picked, answeredAt}` and
   `convex/lib/submit.ts` (`submitAnswers`) does the work in one transaction:
   it re-grades each pick, scores Elo sequentially through `scoreAnswer`, appends
   one `answerEvents` row per recorded item, then writes `userStats`,
   `userProgress` and the histogram (`recordProgress`, with the new slot, #239)
   once. `recordProgress` is not idempotent: every answer adds a rating point
   and a recent entry. It gets only the events the batch actually inserted,
   after the `by_user_event` replay lookup. It skips an `eventId` that is
   already in `recent`, but that backstop only sees the last 50 answers.
   The legacy `answers:answer` is a one-item batch through the same function,
   so it writes the rollups too. Its args and return shape are unchanged, and
   it still throws on an exhausted rate limit (installed clients classify that
   error). No schema change.
   - Per item the batch answers `recorded`, `deduped` (the stored result of an
     `eventId` seen before), `rejected` (unknown or archived question, or a bad
     event id: settled, never retried, #57) or `rate_limited` (not processed,
     keep and retry after `retryAfter` ms). One bad item never fails the batch.
   - A replay is answered from its stored event before the question is looked
     at, so an `eventId` recorded before still returns `deduped` after its
     question was archived. `answers:answer` keeps its old order (an archived
     question throws first). A batch that records nothing (empty, or all
     replays) writes nothing and answers from `userStats`; an account with
     events but no `userStats` gets the newest event's rating and no
     `serverAnswered`, instead of folding its history for free.
   - The `answer` rate limit is charged per recorded item, replays free: one
     limiter call for the whole batch, and only when that is refused one token
     at a time, so the longest prefix that fits is recorded. Elo is sequential,
     so a refused item stops every new item after it.
   - Cost is independent of the history: per item a question lookup and a
     replay lookup, then the `userStats` row, the progress row and (when the bin
     changes) the histogram shard. A 10-item batch measures 13 documents read
     and 12 written, none of them an `answerEvents` row
     (`convex/submitBatch.test.ts`). Only a user with events but no `userStats`
     (they predate it) folds their history, once, bounded by `HISTORY_CAP`.
   - `answeredAt` is the client's clock and untrusted: it dates the rollup
     entries (clamped to the server's now), while the event log keeps server
     time.
   - Until #110 switches the app over, installed clients keep calling
     `answers:answer`.
3. **Backfill (#111).** `convex/rollupsBackfill.ts`. `internal.rollupsBackfill.start`
   (optionally with a `limit`) schedules `step`, which rebuilds `userProgress` and the histogram slot of the
   next users from their events and schedules itself until the users run out
   (see [The backfill](#the-backfill) for the rules and the runbook);
   `internal.rollupsBackfill.stop` ends the chain. Dev
   (`careful-salmon-552`) first, then prod. `internal.rollupsBackfill.check` is
   its read-only counterpart: it folds the events again and compares. The
   backfill rebuilds each row from the events, so a row the write path created
   before it ran ends up as the full fold, and an account that answers after
   it is kept current by phase 2. It sets histogram slots only through
   `moveInHistogram`, never by writing `histogramSlot` directly: the counts
   follow the recorded slots, and a slot written around them drifts. A
   decrement that finds an empty bin is clamped at zero and logs a
   `ratingHistogram: … drift` warning. Check the logs for it after the run,
   because the clamp alone would hide the drift.
4. **Switch reads (#64, done).** `answers:myCompleted`, `answers:myRecent`,
   `stats:history` and `stats:population` read the rollups instead of
   `answerEvents` or a `userStats` scan, and keep their args and return shapes,
   because older APKs call them by name. The current app reads
   `progress:doneIds` and `progress:profile` (the series and the recent
   attempts, one `userProgress` document) and `stats:distribution` (the
   population), so no client source names the legacy functions.
   - **The switch is one flag, not a per-user check.** Every read has the
     rollup path and the old event path (`convex/lib/reads.ts`), and picks by
     `rollupBackfillRun.completedAt`, which a *full* backfill run sets when it
     ends (`start` with no `after` and no `limit`). Until then a deployment reads
     exactly as before, so deploying this ahead of the prod backfill shows no
     one an empty or partial profile. "This user has a `userProgress` row" is not
     a safe test: since #109 an account that predates the rollups gets a row with
     only its newest answers on its first answer, and the histogram holds only
     players who answered since. Only the finished backfill makes them whole.
   - **Rollback is one command.** `npx convex run rollupsBackfill:setReady
     '{"ready":false}'` returns every read to the events at once; `{"ready":true}`
     turns the rollups on again (for a deployment whose rows were built another
     way, after a clean `check`).
   - **`completedAt` outlives reruns and schema changes.** A later `start`
     does not clear it, and nothing clears it on deploy. A rebuild that changes
     what a row means (a new field in the fold, a changed cap) must be preceded by
     `setReady {"ready":false}`, so reads use the events while the rows are
     rewritten, and followed by a clean `check` and `setReady {"ready":true}`
     (or a full `start`, which switches them on when it ends). `setReady false`
     also stops a chain still running, so its last step cannot undo the rollback.
   - **Cost after the switch.** Per signed-in profile: one `userProgress`, one
     `userStats`, the histogram's shard documents (at most `HISTOGRAM_SHARDS`, 16, each 20
     numbers; #241) and the one control row, whatever the
     history (`convex/rollupReads.test.ts`, "constant number of documents": the
     same count for 30 and 5,000 events, no `answerEvents` read). Before it, the
     same reads scan up to 20,000 events (`HISTORY_CAP`) and 5,001 `userStats` rows.
   - **What changes for a player, after the switch.**
     - The Elo series has at most 200 points, evenly spaced in answers, instead
       of up to 500 thinned from the log.
     - `myRecent` returns at most 50 attempts (`RECENT_MAX`), whatever `limit`
       says; the event read honoured up to 200. The profile's misses list is
       derived from the last 50 attempts, not 100.
     - `population.median` and `percentile` are estimates inside an 80-point bin
       (`populationFromBuckets`); `count` and `buckets` stay exact, and `capped`
       is always `false`.
     - `myCompleted` includes an id whose question row was purged, which the
       event read dropped. Clients ignore ids they have no row for.
   - **Times are the client's.** After the switch `history.t` and
     `myRecent.createdAt` are the rollup's `at`: the client clock at answer
     time, clamped to the server's now (`answeredAt` in `submitBatch`), where the
     event read returned the server's `createdAt`. Charts only need the order and
     the spacing, which both keep.
   - The done list is fetched once per device session (`syncOnSignIn`, an
     imperative `client.query`), never subscribed to. The profile reads the
     device's copy, which answers extend. It resolves ids against the bundled
     bank, not a subscription to the server's list. Ids the bank does not hold
     (an account that played a newer bank) are skipped before the 50-row cap
     (`buildDoneList`'s `known`), so they do not shorten the list. At sign-in the
     server's list is merged with the correct answers still queued in the outbox
     (`withPendingDone`), so an offline answer survives a cold start.
5. **Narrow.** Only after the backfill check prints zero mismatches on prod
   and the old clients' release window has passed:
   - drop the `answerEvents.by_user_question` index. It only serves the 5 s
     retry window of clients that send no `eventId`. Replay dedupe is the
     `by_user_event` lookup. Removing an index deletes no data.
   - make `userProgress` reads required: delete the event path in
     `convex/lib/reads.ts` and the `completedAt` switch.

## The backfill

Rules (`convex/rollupsBackfill.ts`, tested in `convex/rollupsBackfill.test.ts`):

- **Idempotent.** A user's row is replaced by the fold of their events
  (`rebuildProgress`), never added to, so a user processed twice ends in the
  same state. Re-running is the way to resume: there is no cursor to lose.
  (`start` also takes `after`, the `after=` a step logged, to skip the users
  already done.) A new `start` supersedes a chain still running: the control
  row (`rollupBackfillRun`, one row, a new table) holds the run number, and a
  step of an older run ends without touching a user.
- **Stoppable, and testable on a few users.** `rollupsBackfill:stop` sets the
  flag on that row: the chain ends at its next step (a step already running
  finishes its users first). Rows built stay, and they are correct; `start`
  continues. `start` takes `{"limit": N}` to visit only the first N users, so
  the production run can rebuild one or two and `check {"limit": N}` them
  before the full run. Cancelling the scheduled functions in the Convex
  dashboard (Functions → Scheduled) also works, and is safe for the same reason.
- **Safe while players answer.** A user's events, `userStats`, `userProgress`
  and histogram shard are read and written in one transaction. A concurrent
  `answers:submitBatch` either landed first (its event is in the fold) or
  conflicts with the rebuild and retries after it (its answer is then added
  once by the write path). Nothing is double-counted in either order.
- **Bounded (#65).** One `.take(20)` over `users` per step and one capped
  history read per user (`HISTORY_CAP`). A step stops after the user that
  crosses a budget of 6,000 events plus question lookups and continues from
  there, so a step reads at most that budget plus one history (20,000), under
  the 32,000-document limit. No paginate loop. Question lookups assume a user
  has answered fewer than about 4,000 distinct questions (the transaction's 4,096
  database calls); the bank is about 1,250.
- **Who gets a row.** Every user with live events, every user eligible for the
  histogram, and any user who already has a row. Everyone else gets none, so
  the table holds no empty rows. A user whose deletion has started is skipped.
- **Eligibility is the population query's.** `slotFor` over the stored
  `userStats`: `serverAnswered >= 20`. So:
  - events but no `userStats` row: progress from the events, no slot. They
    are not in `stats:population` either. Their first recorded answer folds
    their history into a `userStats` row and moves them into the histogram.
  - a `userStats` row without `serverAnswered` (seeded, device-imported
    totals): no slot, whatever `answered` says.
  - eligible but without events: an empty progress row, which holds the slot.
- **What the fold leaves out.** Events whose question row is gone (purged after
  archiving) are skipped, as `answers:myCompleted` and `myRecent` skip them, so
  the series has one point fewer per such event. History past `HISTORY_CAP` is
  folded from the newest events only, the window the old reads saw.
- **Timestamps.** A rebuild dates `recent[].at` and the series points with the
  event's server `createdAt`, where `submitBatch` stores the client's clamped
  `answeredAt`. Harmless: the reads show relative order and rough dates, and the
  check compares neither.

### Runbook

Name the deployment on every command. Dev is `careful-salmon-552`, production
is `moonlit-blackbird-812`; a `--deployment` flag beats `.env.local`, so the
command says where it runs. `$D` below is that name.

```bash
D=careful-salmon-552          # or moonlit-blackbird-812, after the owner approves

# 0. Code first: the functions must exist on the target.
npx convex dev --once                    # dev
#   prod: merge to main (Vercel runs `convex deploy`), or `npx convex deploy`.
#   The deploy adds one table (rollupBackfillRun) and runs nothing by itself.
#   Take the export from docs/backups.md first.

# 1. Baseline, read-only. Expect mismatches on a deployment that has no rows yet.
npx convex run rollupsBackfill:check '{}' --deployment $D

# 2. Trial on the first two users, then compare just them.
npx convex run rollupsBackfill:start '{"limit": 2}' --deployment $D
timeout 25 npx convex logs --deployment $D --history 100 | grep "rollups backfill"   # "limit reached"
npx convex run rollupsBackfill:check '{"limit": 2}' --deployment $D                  # ok: true

# 3. The full run. Returns at once; the chain runs in the scheduler.
npx convex run rollupsBackfill:start '{}' --deployment $D
#    `convex logs` follows forever, so bound it. One `done` line with the totals:
timeout 25 npx convex logs --deployment $D --history 200 | grep "rollups backfill"

# 4. After: must print "ok": true, "mismatches": 0 and histogram.total == histogram.eligible.
npx convex run rollupsBackfill:check '{}' --deployment $D

# 5. Drift: this must print nothing (no "ratingHistogram: … drift" warning).
timeout 25 npx convex logs --deployment $D --history 500 | grep "ratingHistogram:"

# Stop at any point. The chain ends at its next step; built rows stay; `start` resumes.
npx convex run rollupsBackfill:stop '{}' --deployment $D
```

Never use `--prod` from a worktree: it fails without `.env.local`, and the flag
hides the target.
`check` takes `{"limit": N}` to compare only the first N users (the histogram is
then not compared). While players answer, a page can see a user either side of
their answer: run `check` again before reading a mismatch as real; a real one
repeats. A user whose account deletion is running shows a transient
`differingBins` until `removeRollups` takes them out of the histogram (the check
skips them, the histogram still holds them): run `check` again once the deletion
has finished. If a run is interrupted, run `start` again.

The check does not share the backfill's fold: its expected done list is
`answers:myCompleted`'s read path written out again (history after a pending
reset's bound, unique correct questions, one lookup each), and it compares the
list in order when the history is not capped.

Recovery: nothing here is destructive. A wrong row is repaired by running
`start`; the tables can be dropped and rebuilt, because `answerEvents` is the
source. `docs/backups.md` has the export to take before the production run.

## The answer log

`answerEvents` stays append-only. Indexes reviewed for #108:

| Index | Used by | Keep? |
|---|---|---|
| `by_user` (`userId`, `createdAt`) | history reads, reset and deletion batches, the backfill | Yes |
| `by_user_event` (`userId`, `eventId`) | exact replay dedupe | Yes |
| `by_user_question` (`userId`, `questionId`) | the 5 s retry rule in `answers:answer` for clients without `eventId` | Until phase 5 |

Slimmer rows are a later narrow step, not part of the widen. `category` and
`difficulty` copy the question so the fold never joins, and `ratingBefore`
repeats the previous event's `ratingAfter`. Making any of them optional is a
widen that existing rows already satisfy. Dropping them from new writes waits
until the backfill and recalculation (WP5) no longer read them.
