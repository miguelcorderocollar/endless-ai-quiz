import { v } from "convex/values";
import { query } from "./_generated/server";
import { optionalUser } from "./access";
import { historyOf, populationOf } from "./lib/reads";

export { MIN_POPULATION_ANSWERS } from "./lib/reads";
export type { Population } from "./lib/reads";

/**
 * Stats reads (#11, #64). Everything here derives from one rollup document per
 * kind (`userProgress`, the `ratingHistogram` shard, `userStats`), never from
 * the event log or a scan of every player, once the rollups backfill has
 * finished (`convex/lib/reads.ts` says what runs before). The aggregate
 * component (#8) is still the way to an exact global rank at real scale.
 *
 * The histogram geometry comes from `src/lib/quiz/histogram.ts`, shared with
 * the native chart: the server bins with the same constants the app marks with.
 */

const populationValidator = v.object({
  count: v.number(), median: v.union(v.number(), v.null()),
  buckets: v.array(v.number()), percentile: v.union(v.number(), v.null()),
  capped: v.boolean(),
});

/**
 * Caller's rating series for the Elo-over-time chart: the rollup's downsampled
 * points (at most `SERIES_MAX_POINTS`, evenly spaced in answers). Installed
 * apps call this by name; the current app reads it through `progress:profile`.
 */
export const history = query({
  args: {},
  returns: v.array(v.object({ t: v.number(), r: v.number() })),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    return userId ? historyOf(ctx, userId) : [];
  },
});

/**
 * Population ratings for the distribution view: median line, histogram, and
 * the caller's percentile, from the histogram doc. Exact in `count`, a bin-wide
 * estimate in `median` and `percentile` (`populationFromBuckets`). Installed
 * apps call this by name; the current app reads it as `stats:distribution`.
 */
export const population = query({
  args: {},
  returns: populationValidator,
  handler: async (ctx) => populationOf(ctx, await optionalUser(ctx)),
});

/** `population` under the name the app reads, so no client source names the legacy function. */
export const distribution = query({
  args: {},
  returns: populationValidator,
  handler: async (ctx) => populationOf(ctx, await optionalUser(ctx)),
});
