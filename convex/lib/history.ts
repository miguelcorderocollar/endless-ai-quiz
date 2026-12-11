import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { STARTING_ELO } from "../../src/lib/quiz/elo";

/**
 * Reads over one user's answer history (#65). No function here loops over
 * `.paginate()`: Convex allows one paginated query per query function ("This
 * query function ran multiple paginated queries", reproduced on dev with 600
 * events), so every read is a single bounded `.take()` over an index range,
 * and every job too big for one transaction continues through the scheduler.
 */

/**
 * The most events any single read takes: the newest ones. 20,000 small rows
 * stay well inside a transaction's 32,000 documents and 16 MiB read, and cover
 * years of daily play. Older history stays in the log but leaves these reads.
 */
export const HISTORY_CAP = 20_000;

/** Events deleted per transaction by `resetProgress` and its continuation. */
export const RESET_BATCH = 200;

type Ctx = QueryCtx | MutationCtx;

/**
 * Where the caller's live history starts. A reset deletes old events in
 * batches (`continueReset`), so until it finishes they are still in the table;
 * every read skips them through this bound, which makes the reset instant for
 * the player however long the cleanup takes. Undefined means no reset pending.
 */
export function historyStart(user: Doc<"users"> | null): number | undefined {
  return user?.progressResetAt;
}

/** The caller's events after `since`, oldest first, through `by_user`. */
export function userEvents(ctx: Ctx, userId: Id<"users">, since: number | undefined) {
  return ctx.db.query("answerEvents").withIndex("by_user", (q) =>
    since === undefined ? q.eq("userId", userId) : q.eq("userId", userId).gt("createdAt", since));
}

/** True when an event found through another index predates a pending reset. */
export function beforeReset(event: { createdAt: number }, since: number | undefined) {
  return since !== undefined && event.createdAt <= since;
}

/** The newest `HISTORY_CAP` live events, oldest first. One bounded read. */
export async function recentHistory(ctx: Ctx, userId: Id<"users">, since: number | undefined) {
  const newest = await userEvents(ctx, userId, since).order("desc").take(HISTORY_CAP);
  return newest.reverse();
}

export type CategoryCount = { category: string; answered: number; correct: number };

/** The rollup a run of events adds up to. `rating` is the last event's. */
export type Fold = {
  answered: number;
  correct: number;
  bestStreak: number;
  trailingStreak: number;
  byCategory: CategoryCount[];
  rating: number;
};

export const emptyFold = (): Fold => ({
  answered: 0, correct: 0, bestStreak: 0, trailingStreak: 0, byCategory: [], rating: STARTING_ELO,
});

/** Adds one answer to a fold, in place. Shared by the history fold and the first answer. */
export function foldAnswer(
  fold: Fold,
  e: { correct: boolean; category: string; ratingAfter: number },
): Fold {
  fold.answered += 1;
  fold.rating = e.ratingAfter;
  if (e.correct) {
    fold.correct += 1;
    fold.trailingStreak += 1;
    fold.bestStreak = Math.max(fold.bestStreak, fold.trailingStreak);
  } else {
    fold.trailingStreak = 0;
  }
  const entry = fold.byCategory.find((c) => c.category === e.category);
  if (entry) {
    entry.answered += 1;
    if (e.correct) entry.correct += 1;
  } else {
    fold.byCategory.push({ category: e.category, answered: 1, correct: e.correct ? 1 : 0 });
  }
  return fold;
}

/**
 * Folds the account's own live events into a rollup, for accounts whose
 * events predate `userStats` (or whose rollup was lost). The one fold behind
 * `answer`, `ensureStats` and `claimProgress`.
 */
export async function foldEvents(ctx: Ctx, userId: Id<"users">, since: number | undefined): Promise<Fold> {
  const fold = emptyFold();
  for (const e of await recentHistory(ctx, userId, since)) foldAnswer(fold, e);
  return fold;
}

/** The `userStats` row a fold stands for: every folded answer was scored by the server. */
export function statsFromFold(userId: Id<"users">, fold: Fold, now: number) {
  return {
    userId,
    rating: fold.rating,
    answered: fold.answered,
    serverAnswered: fold.answered,
    correct: fold.correct,
    streak: fold.trailingStreak,
    bestStreak: fold.bestStreak,
    byCategory: fold.byCategory,
    updatedAt: now,
  };
}

/**
 * Rebuilds a missing rollup from the account's own live events: the rating is
 * the latest event's, the counts are folded, device-local totals are ignored.
 * The one rebuild behind `ensureStats` and `users.claimProgress`. Returns
 * false, writing nothing, when the rollup exists or there are no events.
 */
export async function rebuildMissingStats(
  ctx: MutationCtx,
  userId: Id<"users">,
  since: number | undefined,
): Promise<boolean> {
  const existing = await ctx.db
    .query("userStats")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(1);
  if (existing.length > 0) return false;
  const folded = await foldEvents(ctx, userId, since);
  if (folded.answered === 0) return false;
  await ctx.db.insert("userStats", statsFromFold(userId, folded, Date.now()));
  return true;
}

/** A rating change as every `answer` path reports it: the actual move, to one decimal. */
export function roundDelta(ratingBefore: number, ratingAfter: number): number {
  return Math.round((ratingAfter - ratingBefore) * 10) / 10;
}

/**
 * Deletes one batch of the events a reset retired (created at or before
 * `resetAt`), oldest first. Taking from the start of the range each time means
 * deleting rows never invalidates a cursor, so a retried batch is safe.
 * Returns whether the range is now empty.
 */
export async function deleteResetBatch(ctx: MutationCtx, userId: Id<"users">, resetAt: number) {
  const rows = await ctx.db.query("answerEvents")
    .withIndex("by_user", (q) => q.eq("userId", userId).lte("createdAt", resetAt))
    .take(RESET_BATCH + 1);
  const batch = rows.slice(0, RESET_BATCH);
  for (const row of batch) await ctx.db.delete(row._id);
  return { deleted: batch.length, done: rows.length <= RESET_BATCH };
}

/** Schedules the next reset batch in a fresh transaction. */
export async function scheduleResetBatch(ctx: MutationCtx, userId: Id<"users">) {
  await ctx.scheduler.runAfter(0, internal.users.continueReset, { userId });
}
