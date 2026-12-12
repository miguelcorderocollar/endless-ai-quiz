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
answers into one write; `moveInHistogram` moves a player between bins and
writes nothing when the bin did not change; `removeRollups` runs on progress
reset and account deletion.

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
- The histogram starts with one shard. Each player's slot (shard and bin) is
  stored on their `userProgress`, and a move always leaves the recorded slot.
  That makes `HISTOGRAM_SHARDS` safe to raise later without a migration.

## Phases

1. **Widen (#108, this change).** Add the two tables. Both are new, so the
   deploy needs nothing from existing rows. No answer path writes them yet.
   Reset and deletion already clean them up, so no row can outlive its owner.
2. **Write (#109, done).** `answers:submitBatch` takes up to
   `SUBMIT_BATCH_MAX` (25) items `{eventId, questionId, picked, answeredAt}` and
   `convex/lib/submit.ts` (`submitAnswers`) does the work in one transaction:
   it re-grades each pick, scores Elo sequentially through `scoreAnswer`, appends
   one `answerEvents` row per recorded item, then writes `userStats`,
   `userProgress` (`recordProgress`) and the histogram (`moveInHistogram`)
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
3. **Backfill (#111).** An internal mutation with scheduler continuation
   builds `userProgress` and histogram slots from each user's events: dev
   (`careful-salmon-552`) first, then prod. A check script compares `doneIds`
   with the old fold and the histogram total with the eligible count. The
   backfill rebuilds each row from the events, so a row the write path created
   before it ran ends up as the full fold, and an account that answers after
   it is kept current by phase 2. It sets histogram slots only through
   `moveInHistogram`, never by writing `histogramSlot` directly: the counts
   follow the recorded slots, and a slot written around them drifts. A
   decrement that finds an empty bin is clamped at zero and logs a
   `ratingHistogram: … drift` warning. Check the logs for it after the run,
   because the clamp alone would hide the drift.
4. **Switch reads.** `answers:myCompleted`, `answers:myRecent`,
   `stats:history` and `stats:population` read the rollups instead of
   `answerEvents` or a `userStats` scan. Keep the old functions answering
   the same shapes, because older APKs call them by name.
5. **Narrow.** Only after the backfill check prints zero mismatches on prod
   and the old clients' release window has passed:
   - drop the `answerEvents.by_user_question` index. It only serves the 5 s
     retry window of clients that send no `eventId`. Replay dedupe is the
     `by_user_event` lookup. Removing an index deletes no data.
   - make `userProgress` reads required (no fold fallback).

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
