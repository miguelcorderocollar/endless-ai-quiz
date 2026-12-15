import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { HISTOGRAM_BINS, bucketForRating, bucketRange } from "../../src/lib/quiz/histogram";
import { HISTOGRAM_MIN_ANSWERS, RECENT_MAX, getProgress, readHistogram } from "./rollups";
import { historyStart, recentHistory, userEvents } from "./history";

/**
 * The per-user and population reads behind the profile (#64, phase 4 of
 * `docs/rollups-migration.md`). Each read has two paths:
 *
 * - **Rollups** (`userProgress`, `ratingHistogram`, `userStats`): a constant
 *   number of documents, whatever the history. This is the target of
 *   architecture decision 6.
 * - **Events** (the old path): one bounded read of the caller's newest
 *   `HISTORY_CAP` events (or up to `POPULATION_CAP` `userStats` rows), which is
 *   what the reads did before the rollups existed.
 *
 * Which path runs is one switch, `rollupsReady`: the backfill (#111) sets it
 * when a run over every user finishes. Until then a deployment reads exactly
 * as before, so merging this before the prod backfill cannot show anyone an
 * empty or partial profile. The switch is per deployment and not "this user
 * has a row" on purpose: since #109 every answer writes a rollup, so an
 * account that predates it and answered once holds a row with only its newest
 * answers, and the histogram holds only the players who answered since. A
 * missing row is not evidence that a row is complete; the finished backfill is.
 *
 * The events path goes when the narrow step of the migration does (phase 5).
 * Old installed apps call the same functions by name and get the same shapes.
 */

type Ctx = QueryCtx;

/** Whether the rollups are complete on this deployment: the backfill finished. One small document. */
export async function rollupsReady(ctx: Ctx): Promise<boolean> {
  const control = await ctx.db.query("rollupBackfillRun").first();
  return control?.completedAt !== undefined;
}

/** `answers:myCompleted`: the public ids answered correctly at least once, first answer first. */
export async function doneIdsOf(ctx: Ctx, userId: Id<"users">): Promise<string[]> {
  if (await rollupsReady(ctx)) return (await getProgress(ctx, userId))?.doneIds ?? [];
  const since = historyStart(await ctx.db.get(userId));
  const events = await recentHistory(ctx, userId, since);
  const correctIds = [...new Set(events.filter((e) => e.correct).map((e) => e.questionId))];
  const questions = await Promise.all(correctIds.map((id) => ctx.db.get(id)));
  return questions.flatMap((q) => (q ? [q.questionId] : []));
}

export type HistoryPoint = { t: number; r: number };
export type RecentAttempt = { questionId: string; correct: boolean; createdAt: number };

/** The most `answers:myRecent` returns from the rollups: what `userProgress.recent` holds. */
export const RECENT_READ_MAX = RECENT_MAX;
/** The Elo chart's most points from the events path. The rollup's series is shorter (`SERIES_MAX_POINTS`). */
const HISTORY_POINTS = 500;

/** `stats:history` from the events: every answer's rating, thinned to `HISTORY_POINTS`. */
async function historyFromEvents(ctx: Ctx, userId: Id<"users">): Promise<HistoryPoint[]> {
  const since = historyStart(await ctx.db.get(userId));
  const points = (await recentHistory(ctx, userId, since)).map((e) => ({ t: e.createdAt, r: e.ratingAfter }));
  if (points.length <= HISTORY_POINTS) return points;
  const stride = points.length / HISTORY_POINTS;
  return points.filter((_, i) => Math.floor(i % stride) === 0);
}

/** `answers:myRecent` from the events: the newest `n` attempts, newest first. */
async function recentFromEvents(ctx: Ctx, userId: Id<"users">, n: number): Promise<RecentAttempt[]> {
  const since = historyStart(await ctx.db.get(userId));
  const events = await userEvents(ctx, userId, since).order("desc").take(n);
  const questions = await Promise.all(events.map((e) => ctx.db.get(e.questionId)));
  return events.flatMap((e, i) => {
    const publicId = questions[i]?.questionId;
    return publicId ? [{ questionId: publicId, correct: e.correct, createdAt: e.createdAt }] : [];
  });
}

const historyOfProgress = (progress: Doc<"userProgress"> | null): HistoryPoint[] =>
  (progress?.ratingSeries.points ?? []).map((p) => ({ t: p.at, r: p.rating }));
const recentOfProgress = (progress: Doc<"userProgress"> | null, n: number): RecentAttempt[] =>
  (progress?.recent ?? []).slice(0, n).map((r) => ({ questionId: r.questionId, correct: r.correct, createdAt: r.at }));

/** `stats:history`: the rating after answers over time, oldest first. */
export async function historyOf(ctx: Ctx, userId: Id<"users">): Promise<HistoryPoint[]> {
  if (await rollupsReady(ctx)) return historyOfProgress(await getProgress(ctx, userId));
  return historyFromEvents(ctx, userId);
}

/**
 * `answers:myRecent`: the newest attempts, newest first. The rollup keeps the
 * last `RECENT_MAX` (50), so a `limit` above that returns 50 once the rollups
 * are on; the events path honoured up to 200.
 */
export async function recentOf(ctx: Ctx, userId: Id<"users">, limit: number): Promise<RecentAttempt[]> {
  const n = Math.min(Math.max(limit, 1), 200);
  if (await rollupsReady(ctx)) return recentOfProgress(await getProgress(ctx, userId), n);
  return recentFromEvents(ctx, userId, n);
}

/** What the profile screen reads besides the totals: the chart series and the recent attempts. */
export async function profileOf(ctx: Ctx, userId: Id<"users">, recentLimit: number) {
  const n = Math.min(Math.max(recentLimit, 1), 200);
  if (await rollupsReady(ctx)) {
    // One document for both.
    const progress = await getProgress(ctx, userId);
    return { history: historyOfProgress(progress), recent: recentOfProgress(progress, n) };
  }
  return { history: await historyFromEvents(ctx, userId), recent: await recentFromEvents(ctx, userId, n) };
}

// ---------------------------------------------------------------------------
// Population
// ---------------------------------------------------------------------------

export type Population = {
  count: number;
  median: number | null;
  buckets: number[];
  percentile: number | null;
  capped: boolean;
};

const POPULATION_CAP = 5000;
export const MIN_POPULATION_ANSWERS = HISTOGRAM_MIN_ANSWERS;

const emptyPopulation = (capped: boolean): Population => ({
  count: 0, median: null, buckets: new Array<number>(HISTOGRAM_BINS).fill(0), percentile: null, capped,
});

/**
 * The population from the histogram alone: counts per bin, so the median and
 * the caller's percentile are estimates inside a bin (80 rating points wide).
 *
 * - `median`: the middle player (index `floor(n / 2)` of the ranking, as the
 *   exact version took it), placed within their bin by their rank in it.
 * - `percentile`: players in lower bins, plus half of the others in the
 *   caller's own bin, over all players. A lone player is at 0, as before.
 *
 * Pure: `mine` is the caller's rating when they are eligible, else null.
 */
export function populationFromBuckets(buckets: readonly number[], mine: number | null): Population {
  const count = buckets.reduce((sum, n) => sum + n, 0);
  if (count === 0) return emptyPopulation(false);

  const middle = Math.floor(count / 2);
  let before = 0;
  let median: number | null = null;
  for (let i = 0; i < buckets.length; i++) {
    const n = buckets[i] ?? 0;
    if (middle < before + n) {
      const [low, high] = bucketRange(i);
      median = Math.round(low + (high - low) * ((middle - before + 0.5) / n));
      break;
    }
    before += n;
  }

  let percentile: number | null = null;
  if (mine !== null) {
    const bin = bucketForRating(mine);
    let below = 0;
    for (let i = 0; i < bin; i++) below += buckets[i] ?? 0;
    const others = Math.max((buckets[bin] ?? 0) - 1, 0);
    percentile = Math.round(((below + others / 2) / count) * 100);
  }
  return { count, median, buckets: [...buckets], percentile, capped: false };
}

async function statsOf(ctx: Ctx, userId: Id<"users">) {
  return ctx.db.query("userStats").withIndex("by_user", (q) => q.eq("userId", userId)).take(1)
    .then((rows) => rows[0] ?? null);
}

/** The exact population from up to `POPULATION_CAP` `userStats` rows: the events-era read. */
async function populationFromStats(ctx: Ctx, userId: Id<"users"> | null): Promise<Population> {
  const rows = await ctx.db
    .query("userStats")
    .withIndex("by_serverAnswered", (q) => q.gte("serverAnswered", MIN_POPULATION_ANSWERS))
    .order("desc")
    .take(POPULATION_CAP + 1);
  const capped = rows.length > POPULATION_CAP;
  const ratings = rows.slice(0, POPULATION_CAP).map((r) => r.rating);
  if (ratings.length === 0) return emptyPopulation(capped);

  const sorted = [...ratings].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? null;
  const buckets = new Array<number>(HISTOGRAM_BINS).fill(0);
  for (const r of ratings) {
    const i = bucketForRating(r);
    buckets[i] = (buckets[i] ?? 0) + 1;
  }
  let percentile: number | null = null;
  const mine = userId ? await statsOf(ctx, userId) : null;
  if (mine && (mine.serverAnswered ?? 0) >= MIN_POPULATION_ANSWERS) {
    const below = sorted.filter((r) => r < mine.rating).length;
    percentile = Math.round((below / sorted.length) * 100);
  }
  return { count: ratings.length, median, buckets, percentile, capped };
}

/**
 * `stats:population`: the median, the histogram and the caller's percentile.
 * From the rollups it reads the histogram shard(s) and the caller's one
 * `userStats` row, so it costs the same with one player or a million, and an
 * answer by someone else invalidates it only when it moves a bin.
 */
export async function populationOf(ctx: Ctx, userId: Id<"users"> | null): Promise<Population> {
  if (!(await rollupsReady(ctx))) return populationFromStats(ctx, userId);
  const { buckets } = await readHistogram(ctx);
  const mine = userId ? await statsOf(ctx, userId) : null;
  const eligible = mine !== null && (mine.serverAnswered ?? 0) >= MIN_POPULATION_ANSWERS;
  return populationFromBuckets(buckets, eligible ? mine.rating : null);
}
