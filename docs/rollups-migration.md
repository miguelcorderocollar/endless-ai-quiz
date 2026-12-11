# Rollups migration (WP2)

How the per-user rollups from [architecture decision 6](architecture.md#6-per-user-data-store-answers-read-rollups)
reach production without breaking a row or an installed APK. A push to `main`
deploys `convex/` to production (`moonlit-blackbird-812`), and Convex refuses
a schema that does not match the stored data. So every step widens first and
narrows only after the data and the clients have moved.

## The documents (#108)

| Table | Shape | Bound |
|---|---|---|
| `userProgress` | one per user: `doneIds` (public ids answered correctly), `ratingSeries` (`stride`, `pending`, `points`), `recent`, `histogramSlot` | 2,100 done ids, 200 points, 50 recent: about 29 KB, measured in `convex/rollups.test.ts` |
| `ratingHistogram` | one per shard: `buckets` (the bins of `src/lib/quiz/histogram.ts`), `total` | `HISTOGRAM_BINS` numbers |

The helpers live in `convex/lib/rollups.ts`. `recordProgress` folds a batch of
answers into one write; `moveInHistogram` moves a player between bins and
writes nothing when the bin did not change; `removeRollups` runs on progress
reset and account deletion.

- `doneIds` stores public ids (`con-0042`, 8 bytes) rather than
  `Id<"questions">` (32 bytes). With document ids a 2,100-question bank would
  pass 64 KB.
- The rating series halves when it passes 200 points and doubles its stride,
  so the points stay evenly spaced in answers for any career length.
- A player is in the histogram once they have `HISTOGRAM_MIN_ANSWERS` (20)
  server-scored answers, the same bar as the population query it replaces.
- The histogram starts with one shard. Each player's slot (shard and bin) is
  stored on their `userProgress`, and a move always leaves the recorded slot.
  That makes `HISTOGRAM_SHARDS` safe to raise later without a migration.

## Phases

1. **Widen (#108, this change).** Add the two tables. Both are new, so the
   deploy needs nothing from existing rows. No answer path writes them yet.
   Reset and deletion already clean them up, so no row can outlive its owner.
2. **Write (#109).** `answers:submitBatch` calls `recordProgress` and
   `moveInHistogram` once per batch. The legacy `answers:answer` becomes a
   one-item batch, so it writes the rollups too.
3. **Backfill (#111).** An internal mutation with scheduler continuation
   builds `userProgress` and histogram slots from each user's events: dev
   (`careful-salmon-552`) first, then prod. A check script compares `doneIds`
   with the old fold and the histogram total with the eligible count. The
   backfill rebuilds each row from the events, so a row the write path created
   before it ran ends up as the full fold, and an account that answers after
   it is kept current by phase 2.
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
