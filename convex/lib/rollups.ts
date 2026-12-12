import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { HISTOGRAM_BINS, bucketForRating } from "../../src/lib/quiz/histogram";
import { DONE_IDS_MAX } from "../../src/lib/questions/limits";

export { DONE_IDS_MAX };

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
 * `submitAnswers` (`convex/lib/submit.ts`, #109) writes them on every answer;
 * #111 backfills existing accounts. See `docs/rollups-migration.md`.
 */

/** At most this many points in a rating series; past it the series halves. */
export const SERIES_MAX_POINTS = 200;
/** The newest answers kept on `userProgress`, newest first. */
export const RECENT_MAX = 50;
/**
 * Server-scored answers before a player counts in the histogram. The same bar
 * as the population query (`MIN_POPULATION_ANSWERS` in `convex/lib/reads.ts`), so
 * the histogram replaces that scan without moving anyone in or out.
 */
export const HISTOGRAM_MIN_ANSWERS = 20;
/**
 * Histogram shards (#241). A batch that moves a player to another bin rewrites
 * one shard, and one shard was one document that every concurrent move
 * collided on (a load test of 20 players, 5 at a time, turned 120 batches into
 * 204 executions and failed 3). A player's shard is `shardFor(userId)`: stable,
 * so the same player always lands on the same document, and spread evenly
 * across the others. 16 shards of 20 small numbers cost a population read 16
 * tiny documents.
 *
 * Raising or lowering it is safe at any time, with no migration: a player's
 * slot (shard and bin) is recorded on their `userProgress`, a move always
 * leaves the shard they were counted in, and a read sums every shard. A player
 * recorded on another shard than `shardFor` now gives (every player counted
 * while this was 1 sits on shard 0) stays there while their bin holds, so a
 * change of this number writes nothing by itself, and moves to their own shard
 * the next time their bin changes. Keep it under `HISTOGRAM_SHARDS_READ_CAP`.
 */
export const HISTOGRAM_SHARDS = 16;

export type RatingPoint = { at: number; rating: number };
/**
 * A rating series that never grows past `SERIES_MAX_POINTS`. Each point stands
 * for `stride` answers (the rating after the last of them); `pending` answers
 * since the last point have not earned one yet. When the series overflows,
 * every second point goes and the stride doubles, so the points stay evenly
 * spaced in answers however long the player plays.
 */
export type RatingSeries = { stride: number; pending: number; points: RatingPoint[] };
/** `eventId` is the outbox id, when the answer carried one: the replay backstop in `applyAnswers`. */
export type RecentAnswer = { questionId: string; correct: boolean; at: number; eventId?: string };
export type HistogramSlot = { shard: number; bucket: number };

/** One server-scored answer, as the rollups need it. `questionId` is the public id. */
export type ScoredAnswer = {
  questionId: string; correct: boolean; at: number; ratingAfter: number; eventId?: string;
};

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
 *
 * Never throws on size. At `DONE_IDS_MAX` the done list stops growing, with a
 * logged warning: the rollup degrades (a few questions may be drawn again)
 * instead of the answer transaction failing on the document limit.
 *
 * An answer whose `eventId` is already in `recent` is skipped, as a backstop
 * against a replayed batch. It only sees the last `RECENT_MAX` answers, so the
 * caller must still pass only events it actually inserted (see `recordProgress`).
 */
export function applyAnswers(progress: ProgressFields, answers: readonly ScoredAnswer[]): ProgressFields {
  const done = new Set(progress.doneIds);
  const doneIds = [...progress.doneIds];
  let ratingSeries = progress.ratingSeries;
  let recent = progress.recent;
  const seen = new Set(recent.flatMap((r) => (r.eventId ? [r.eventId] : [])));
  let dropped = 0;
  for (const a of answers) {
    if (a.eventId) {
      if (seen.has(a.eventId)) continue;
      seen.add(a.eventId);
    }
    if (a.correct && !done.has(a.questionId)) {
      if (doneIds.length < DONE_IDS_MAX) {
        done.add(a.questionId);
        doneIds.push(a.questionId);
      } else {
        dropped++;
      }
    }
    ratingSeries = appendRating(ratingSeries, { at: a.at, rating: a.ratingAfter });
    const entry: RecentAnswer = { questionId: a.questionId, correct: a.correct, at: a.at };
    if (a.eventId) entry.eventId = a.eventId;
    recent = [entry, ...recent].slice(0, RECENT_MAX);
  }
  if (dropped > 0) {
    console.warn(`userProgress: done list is at DONE_IDS_MAX (${DONE_IDS_MAX}); ${dropped} correct answer(s) not added`);
  }
  return { doneIds, ratingSeries, recent };
}

/** The caller's progress row, or null before it exists. One index read. */
export async function getProgress(ctx: QueryCtx | MutationCtx, userId: Id<"users">) {
  const rows = await ctx.db.query("userProgress")
    .withIndex("by_user", (q) => q.eq("userId", userId)).take(1);
  return rows[0] ?? null;
}

/**
 * Writes a progress row once and returns it as stored, without reading it
 * back (#239). A patch returns the existing row with the fields laid over it;
 * the one insert (a user's first answer) reads the new row once, for its
 * `_creationTime`. `move` is a histogram change from `planHistogramMove`: its
 * `histogramSlot` goes in the same patch as the progress, so a batch that
 * moves a player to another bin still writes `userProgress` once.
 */
async function writeProgress(
  ctx: MutationCtx,
  existing: Doc<"userProgress"> | null,
  userId: Id<"users">,
  next: ProgressFields,
  now: number,
  move: HistogramMove | null = null,
): Promise<Doc<"userProgress">> {
  const fields = { ...next, updatedAt: now };
  if (!existing) {
    const id = await ctx.db.insert("userProgress", {
      userId, ...fields, ...(move?.histogramSlot ? { histogramSlot: move.histogramSlot } : {}),
    });
    return (await ctx.db.get(id))!;
  }
  await ctx.db.patch(existing._id, { ...fields, ...move });
  const merged: Doc<"userProgress"> = { ...existing, ...fields };
  if (move) {
    if (move.histogramSlot) merged.histogramSlot = move.histogramSlot;
    else delete merged.histogramSlot;
  }
  return merged;
}

/**
 * Folds answers into the user's progress: one insert or one patch, and no
 * read after it (#239). Returns the row as stored.
 *
 * `to`, when given (a slot, or null for "not in the histogram"), also moves the
 * player in the histogram, with the new slot in this same patch: a batch writes
 * `userProgress` once, however far the player's rating moved. Leave it out to
 * leave the histogram alone. The shards are touched by `planHistogramMove`
 * exactly as `moveInHistogram` does, so a same-bin batch reads no shard (#241).
 *
 * Not idempotent by itself: every answer adds a rating point and a recent
 * entry. Pass only the events this transaction actually inserted, after the
 * `by_user_event` replay lookup, never the raw batch. Answers carrying an
 * `eventId` already in `recent` are skipped as a backstop (`applyAnswers`).
 */
export async function recordProgress(
  ctx: MutationCtx,
  userId: Id<"users">,
  answers: readonly ScoredAnswer[],
  now: number,
  to?: HistogramSlot | null,
): Promise<Doc<"userProgress">> {
  const existing = await getProgress(ctx, userId);
  const next = applyAnswers(existing ?? emptyProgress(), answers);
  const move = to === undefined ? null : await planHistogramMove(ctx, existing?.histogramSlot ?? null, to, now);
  return writeProgress(ctx, existing, userId, next, now, move);
}

/**
 * Replaces a user's progress with the fold of `answers` (oldest first): the
 * backfill's writer (#111). Unlike `recordProgress` it is idempotent: the row
 * is the fold, whatever it held before, so running it twice for the same
 * history writes the same row. It leaves `histogramSlot` alone (a patch only
 * changes the fields it names), so the slot stays the one the counts follow;
 * `moveInHistogram` is the only thing that changes it.
 */
export async function rebuildProgress(
  ctx: MutationCtx,
  userId: Id<"users">,
  answers: readonly ScoredAnswer[],
  now: number,
): Promise<Doc<"userProgress">> {
  const existing = await getProgress(ctx, userId);
  const next = applyAnswers(emptyProgress(), answers);
  return writeProgress(ctx, existing, userId, next, now);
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

/**
 * Where a player belongs in the histogram now, or null while not eligible.
 * Takes the `userStats` row as stored: eligibility reads its own
 * `serverAnswered` field, exactly as `stats:population` filters on it, and
 * never `serverCountOf`, which falls back to `answered` for a legacy row and
 * would count device-imported totals. A row without the field is not eligible.
 */
export function slotFor(
  userId: string,
  stats: Pick<Doc<"userStats">, "rating" | "serverAnswered">,
  shards = HISTOGRAM_SHARDS,
): HistogramSlot | null {
  if ((stats.serverAnswered ?? 0) < HISTOGRAM_MIN_ANSWERS) return null;
  return { shard: shardFor(userId, shards), bucket: bucketForRating(stats.rating) };
}

/**
 * Whether two slots count a player in the same bin. The shard is deliberately
 * not compared: it is where a count is kept, not part of what the histogram
 * says, and a player whose recorded shard differs from `shardFor` now (the
 * shard count changed since they were counted) must not cost a write, or read,
 * of any shard while their bin holds (#241). Used by `moveInHistogram` and by
 * the backfill's check.
 */
export const sameSlot = (a: HistogramSlot | null | undefined, b: HistogramSlot | null | undefined) =>
  (a ?? null) === (b ?? null) || (!!a && !!b && a.bucket === b.bucket);

async function shardDoc(ctx: QueryCtx | MutationCtx, shard: number) {
  const rows = await ctx.db.query("ratingHistogram")
    .withIndex("by_shard", (q) => q.eq("shard", shard)).take(1);
  return rows[0] ?? null;
}

/** A shard's buckets at the current geometry: padded, or trimmed into the last bin. */
export function normalizedBuckets(buckets: readonly number[]): number[] {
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
  // Never below zero, but say so: a decrement with nothing to take means the
  // histogram and the recorded slots have drifted (a slot written around
  // `moveInHistogram`, or a shard reset), and the clamp alone would hide it.
  const before = buckets[slot.bucket] ?? 0;
  if (by < 0 && before === 0) {
    console.warn(`ratingHistogram: shard ${slot.shard} bin ${slot.bucket} is already 0; drift between slots and counts`);
    return;
  }
  buckets[slot.bucket] = before + by;
  const total = buckets.reduce((sum, n) => sum + n, 0);
  if (doc) await ctx.db.patch(doc._id, { buckets, total, updatedAt: now });
  else await ctx.db.insert("ratingHistogram", { shard: slot.shard, buckets, total, updatedAt: now });
}

/** The `userProgress` field change a histogram move makes: the new slot, or none (`undefined` removes it). */
export type HistogramMove = { histogramSlot: HistogramSlot | undefined };

/**
 * Moves the counts from the slot a player was counted in to the one they
 * belong in now (null: out of the histogram), and returns the field change for
 * their progress row, or null when the bin did not change.
 *
 * Touches no shard, not even to read it, when the bin did not change, which is
 * most answers: a bin is 80 rating points wide. A read alone would put the
 * shard in the transaction's read set and make another player's write to it a
 * conflict (#241). On a move it leaves the recorded shard and enters the shard
 * `to` names. It writes the shards but not the progress row: the caller
 * patches the returned change, in the same patch as its other fields
 * (`recordProgress`, #239) or alone (`moveInHistogram`).
 */
async function planHistogramMove(
  ctx: MutationCtx,
  from: HistogramSlot | null,
  to: HistogramSlot | null,
  now: number,
): Promise<HistogramMove | null> {
  if (sameSlot(from, to)) return null;
  // Two patches of the same shard doc when the shard did not change: cheap,
  // and inside one transaction they cannot interleave with another writer.
  // A move between shards writes two documents, once, and leaves the player
  // on the shard `shardFor` gives them from then on.
  if (from) await bumpShard(ctx, from, -1, now);
  if (to) await bumpShard(ctx, to, 1, now);
  return { histogramSlot: to ?? undefined };
}

/**
 * Moves a player from the slot they were counted in to the one they belong in
 * now (null: out of the histogram), and records the new slot on their progress.
 * See `planHistogramMove` for what it touches. Used by the backfill (#111),
 * which rebuilds the row separately; the answer path passes the slot to
 * `recordProgress` instead and so writes the row once.
 *
 * With `planHistogramMove`, the only source of `histogramSlot` values: nothing
 * else writes the field. A backfill goes through it too: writing a slot
 * directly would leave the counts and the slots out of step.
 */
export async function moveInHistogram(
  ctx: MutationCtx,
  progress: Doc<"userProgress">,
  to: HistogramSlot | null,
  now: number,
): Promise<void> {
  const move = await planHistogramMove(ctx, progress.histogramSlot ?? null, to, now);
  if (move) await ctx.db.patch(progress._id, move);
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
