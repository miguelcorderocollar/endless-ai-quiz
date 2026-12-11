import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { HISTOGRAM_BINS, bucketForRating } from "../../src/lib/quiz/histogram";

/**
 * The rollups behind decision 6 of `docs/architecture.md` (#108): small
 * documents that every per-user and population read comes from, so nothing
 * scans `answerEvents` during play or on a profile view.
 *
 * - `userProgress`, one per user: the done list, a downsampled rating series
 *   and the last answers. Read by a new device (once) and the profile.
 * - `ratingHistogram`, one doc per shard: how many eligible players sit in
 *   each bin of the shared histogram geometry (`src/lib/quiz/histogram.ts`).
 *
 * The pure functions below fold answers into a progress document; the ctx
 * helpers write each document once per call, so a batch of answers
 * (`answers:submitBatch`, #109) costs one write per rollup, not one per answer.
 * Nothing writes these yet: #109 wires them into the answer path and #111
 * backfills existing accounts. See `docs/rollups-migration.md`.
 */

/** At most this many points in a rating series; past it the series halves. */
export const SERIES_MAX_POINTS = 200;
/** The newest answers kept on `userProgress`, newest first. */
export const RECENT_MAX = 50;
/**
 * Server-scored answers before a player counts in the histogram. The same bar
 * as the population query (`MIN_POPULATION_ANSWERS` in `convex/stats.ts`), so
 * the histogram replaces that scan without moving anyone in or out.
 */
export const HISTOGRAM_MIN_ANSWERS = 20;
/**
 * Histogram shards. One until write contention shows up: every eligible
 * answer batch rewrites its shard. Raising it is safe at any time, because a
 * player's slot (shard and bin) is recorded on their `userProgress` and they
 * always leave the slot they were counted in, whatever the count is now.
 */
export const HISTOGRAM_SHARDS = 1;

export type RatingPoint = { at: number; rating: number };
/**
 * A rating series that never grows past `SERIES_MAX_POINTS`. Each point stands
 * for `stride` answers (the rating after the last of them); `pending` answers
 * since the last point have not earned one yet. When the series overflows,
 * every second point goes and the stride doubles, so the points stay evenly
 * spaced in answers however long the player plays.
 */
export type RatingSeries = { stride: number; pending: number; points: RatingPoint[] };
export type RecentAnswer = { questionId: string; correct: boolean; at: number };
export type HistogramSlot = { shard: number; bucket: number };

/** One server-scored answer, as the rollups need it. `questionId` is the public id. */
export type ScoredAnswer = { questionId: string; correct: boolean; at: number; ratingAfter: number };

/** The fields of a `userProgress` row that answers change. */
export type ProgressFields = {
  doneIds: string[];
  ratingSeries: RatingSeries;
  recent: RecentAnswer[];
};

export const emptySeries = (): RatingSeries => ({ stride: 1, pending: 0, points: [] });

export const emptyProgress = (): ProgressFields => ({ doneIds: [], ratingSeries: emptySeries(), recent: [] });

/** Adds one rating to a series, downsampling past `SERIES_MAX_POINTS`. Returns a new series. */
export function appendRating(series: RatingSeries, point: RatingPoint): RatingSeries {
  const pending = series.pending + 1;
  if (pending < series.stride) return { ...series, pending };
  const points = [...series.points, point];
  if (points.length <= SERIES_MAX_POINTS) return { stride: series.stride, pending: 0, points };
  // Keep points 2, 4, 6, … (1-based): each ends a pair of old strides, so the
  // kept ones sit on the new, doubled stride. A dropped tail point leaves its
  // answers pending.
  const kept = points.filter((_, i) => i % 2 === 1);
  const tail = points.length % 2 === 1 ? 1 : 0;
  return { stride: series.stride * 2, pending: tail * series.stride, points: kept };
}

/**
 * Folds answers, oldest first, into a progress document. The done list is the
 * old fold's (`answers:myCompleted`): a question answered correctly once stays
 * done, a later miss does not undo it. Returns new arrays; the input is not
 * changed.
 */
export function applyAnswers(progress: ProgressFields, answers: readonly ScoredAnswer[]): ProgressFields {
  const done = new Set(progress.doneIds);
  const doneIds = [...progress.doneIds];
  let ratingSeries = progress.ratingSeries;
  let recent = progress.recent;
  for (const a of answers) {
    if (a.correct && !done.has(a.questionId)) {
      done.add(a.questionId);
      doneIds.push(a.questionId);
    }
    ratingSeries = appendRating(ratingSeries, { at: a.at, rating: a.ratingAfter });
    recent = [{ questionId: a.questionId, correct: a.correct, at: a.at }, ...recent].slice(0, RECENT_MAX);
  }
  return { doneIds, ratingSeries, recent };
}

/** The caller's progress row, or null before it exists. One index read. */
export async function getProgress(ctx: QueryCtx | MutationCtx, userId: Id<"users">) {
  const rows = await ctx.db.query("userProgress")
    .withIndex("by_user", (q) => q.eq("userId", userId)).take(1);
  return rows[0] ?? null;
}

/** Folds answers into the user's progress: one insert or one patch. */
export async function recordProgress(
  ctx: MutationCtx,
  userId: Id<"users">,
  answers: readonly ScoredAnswer[],
  now: number,
): Promise<Doc<"userProgress">> {
  const existing = await getProgress(ctx, userId);
  const next = applyAnswers(existing ?? emptyProgress(), answers);
  if (existing) {
    await ctx.db.patch(existing._id, { ...next, updatedAt: now });
  } else {
    await ctx.db.insert("userProgress", { userId, ...next, updatedAt: now });
  }
  return (await getProgress(ctx, userId))!;
}

/** Deterministic shard for a user: FNV-1a over the id, mod the shard count. */
export function shardFor(userId: string, shards = HISTOGRAM_SHARDS): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < userId.length; i++) {
    h ^= userId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % shards;
}

/** Where a player belongs in the histogram now, or null while not eligible. */
export function slotFor(
  userId: string,
  stats: { rating: number; serverAnswered: number },
  shards = HISTOGRAM_SHARDS,
): HistogramSlot | null {
  if (stats.serverAnswered < HISTOGRAM_MIN_ANSWERS) return null;
  return { shard: shardFor(userId, shards), bucket: bucketForRating(stats.rating) };
}

const sameSlot = (a: HistogramSlot | null | undefined, b: HistogramSlot | null | undefined) =>
  (a ?? null) === (b ?? null) || (!!a && !!b && a.shard === b.shard && a.bucket === b.bucket);

async function shardDoc(ctx: QueryCtx | MutationCtx, shard: number) {
  const rows = await ctx.db.query("ratingHistogram")
    .withIndex("by_shard", (q) => q.eq("shard", shard)).take(1);
  return rows[0] ?? null;
}

/** A shard's buckets at the current geometry: padded, or trimmed into the last bin. */
function normalizedBuckets(buckets: readonly number[]): number[] {
  const out = new Array<number>(HISTOGRAM_BINS).fill(0);
  buckets.forEach((n, i) => {
    const j = Math.min(i, HISTOGRAM_BINS - 1);
    out[j] = (out[j] ?? 0) + n;
  });
  return out;
}

async function bumpShard(ctx: MutationCtx, slot: HistogramSlot, by: 1 | -1, now: number) {
  const doc = await shardDoc(ctx, slot.shard);
  const buckets = normalizedBuckets(doc?.buckets ?? []);
  // Never below zero: a slot recorded against a since-reset shard is a no-op.
  const before = buckets[slot.bucket] ?? 0;
  if (by < 0 && before === 0) return;
  buckets[slot.bucket] = before + by;
  const total = buckets.reduce((sum, n) => sum + n, 0);
  if (doc) await ctx.db.patch(doc._id, { buckets, total, updatedAt: now });
  else await ctx.db.insert("ratingHistogram", { shard: slot.shard, buckets, total, updatedAt: now });
}

/**
 * Moves a player from the slot they were counted in to the one they belong in
 * now (null: out of the histogram), and records the new slot on their progress.
 * Writes nothing when the slot did not change, which is most answers: a bin is
 * 80 rating points wide. Call it after `recordProgress`, once per batch.
 */
export async function moveInHistogram(
  ctx: MutationCtx,
  progress: Doc<"userProgress">,
  to: HistogramSlot | null,
  now: number,
): Promise<void> {
  const from = progress.histogramSlot ?? null;
  if (sameSlot(from, to)) return;
  // Two patches of the same shard doc when the shard did not change: cheap,
  // and inside one transaction they cannot interleave with another writer.
  if (from) await bumpShard(ctx, from, -1, now);
  if (to) await bumpShard(ctx, to, 1, now);
  await ctx.db.patch(progress._id, { histogramSlot: to ?? undefined });
}

/** The whole histogram: every shard summed. Reads `HISTOGRAM_SHARDS` small docs. */
export async function readHistogram(ctx: QueryCtx | MutationCtx): Promise<{ buckets: number[]; total: number }> {
  const shards = await ctx.db.query("ratingHistogram").take(HISTOGRAM_SHARDS_READ_CAP);
  const buckets = new Array<number>(HISTOGRAM_BINS).fill(0);
  for (const s of shards) {
    normalizedBuckets(s.buckets).forEach((n, i) => { buckets[i] = (buckets[i] ?? 0) + n; });
  }
  return { buckets, total: buckets.reduce((s, n) => s + n, 0) };
}

/** Upper bound on shard docs a read takes, above any shard count we would set. */
const HISTOGRAM_SHARDS_READ_CAP = 64;

/**
 * Drops a user's rollups, for a progress reset or an account deletion: they
 * leave the histogram, and their progress row goes. Idempotent.
 */
export async function removeRollups(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const progress = await getProgress(ctx, userId);
  if (!progress) return;
  if (progress.histogramSlot) await bumpShard(ctx, progress.histogramSlot, -1, Date.now());
  await ctx.db.delete(progress._id);
}
