import { ConvexError } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { rateLimiter } from "../rateLimits";
import {
  type CategoryCount, beforeReset, emptyFold, foldAnswer, foldEvents, historyStart, roundDelta, statsFromFold, userEvents,
} from "./history";
import { type QuestionOutcome, recordQuestionOutcomes } from "./questionStats";
import { HISTOGRAM_MIN_ANSWERS, type ScoredAnswer, moveInHistogram, recordProgress, slotFor } from "./rollups";
import { grade } from "../../src/lib/quiz/core";
import { STARTING_ELO, scoreAnswer } from "../../src/lib/quiz/elo";
import { serverCountOf } from "../../src/lib/quiz/progress";

/**
 * The one writer of answers (#109): `answers:submitBatch` and the legacy
 * `answers:answer` (a one-item batch) both end here. The server re-grades every
 * pick, runs Elo sequentially through the shared core, appends one event per
 * answer, and then writes `userStats`, `userProgress` and `ratingHistogram`
 * once for the whole batch, and `questionStats` once per touched question
 * (#33). Cost is a few reads per item and three rollup writes however many
 * answers a player has, so a long history never grows it.
 */

/** Longest `eventId` accepted. Outbox ids are UUIDs (36); this bounds the index key. */
export const EVENT_ID_MAX = 100;

export type SubmitItem = {
  /** Outbox id: the exact replay key. Absent only for legacy clients of `answers:answer`. */
  eventId?: string;
  /** Public question id. */
  questionId: string;
  picked: string;
  /** Client clock. Untrusted: it only dates the rollup entries, clamped to now. */
  answeredAt?: number;
};

type Scored = { correct: boolean; ratingBefore: number; ratingAfter: number; delta: number };

/**
 * What happened to one item.
 * - `recorded`: scored and appended.
 * - `deduped`: its `eventId` was recorded before; the stored result.
 * - `rejected`: can never succeed (unknown or archived question, bad event id).
 *   Settled for the client: retrying it would only fail again (#57).
 * - `rate_limited`: not processed; the client keeps it and retries after `retryAfter` ms.
 */
export type ItemResult =
  | ({ status: "recorded" | "deduped" } & Scored)
  | { status: "rejected"; reason: "unknown_question" | "invalid_event_id" }
  | { status: "rate_limited"; retryAfter: number };

export type SubmitOutcome = {
  results: ItemResult[];
  /** The account's rating after the batch (unchanged when nothing was recorded). */
  rating: number;
  /**
   * The account's server-scored answer count after the batch, as K counts it.
   * Absent only when nothing was recorded for an account with events but no
   * `userStats` row (it predates the rollup): counting needs the history fold,
   * which a batch that records nothing does not pay. The next recorded batch
   * folds it once and reports it. Never absent on the legacy path.
   */
  serverAnswered?: number;
};

type Plan =
  | { kind: "done"; result: ItemResult }
  | { kind: "pending"; question: Doc<"questions"> }
  /** The same `eventId` as the earlier pending item `of`: it dedupes against it. */
  | { kind: "twin"; of: number };

/** The rating and answer count scoring starts from, plus the rollup row to update. */
type Base = {
  stats: Doc<"userStats"> | null;
  /** The fold of a user with events but no rollup; the rollup is created from it. */
  folded: Awaited<ReturnType<typeof foldEvents>> | null;
  rating: number;
  count: number;
};

async function loadBase(ctx: MutationCtx, userId: Id<"users">, since: number | undefined): Promise<Base> {
  const stats = await ctx.db.query("userStats")
    .withIndex("by_user", (q) => q.eq("userId", userId)).take(1).then((rows) => rows[0] ?? null);
  if (stats) {
    // Legacy imports could choose their Elo. Reset that untrusted baseline
    // once, before scoring the first answer that initializes serverAnswered.
    const legacySeed = stats.seeded && stats.serverAnswered === undefined;
    return {
      stats, folded: null,
      rating: legacySeed ? STARTING_ELO : stats.rating,
      count: legacySeed ? 0 : serverCountOf(stats),
    };
  }
  // A user with events but no rollup (they predate userStats) is counted from
  // their folded events, not as a new player (#120). The fold is paid once: the
  // rollup is created from it. It is empty, and free, for a user with no events.
  const folded = await foldEvents(ctx, userId, since);
  return { stats: null, folded, rating: folded.rating, count: folded.answered };
}

/** The answers the server has scored for this account, as K counts them. Read-only. */
export async function currentServerCount(
  ctx: MutationCtx, userId: Id<"users">, since: number | undefined,
): Promise<number> {
  return (await loadBase(ctx, userId, since)).count;
}

/** The rating and count as stored, without folding history. See `SubmitOutcome.serverAnswered`. */
async function currentState(
  ctx: MutationCtx, userId: Id<"users">, since: number | undefined,
): Promise<{ rating: number; serverAnswered?: number }> {
  const stats = await ctx.db.query("userStats")
    .withIndex("by_user", (q) => q.eq("userId", userId)).take(1).then((rows) => rows[0] ?? null);
  if (stats) {
    const legacySeed = stats.seeded && stats.serverAnswered === undefined;
    return legacySeed
      ? { rating: STARTING_ELO, serverAnswered: 0 }
      : { rating: stats.rating, serverAnswered: serverCountOf(stats) };
  }
  const newest = (await userEvents(ctx, userId, since).order("desc").take(1))[0];
  return newest ? { rating: newest.ratingAfter } : { rating: STARTING_ELO, serverAnswered: 0 };
}

const clampAt = (at: number | undefined, now: number) =>
  at === undefined || !Number.isFinite(at) ? now : Math.min(Math.max(at, 0), now);

/** The newest copy of an eventId, unless a pending reset retired it. */
async function findReplay(ctx: MutationCtx, userId: Id<"users">, eventId: string, since: number | undefined) {
  const found = await ctx.db.query("answerEvents")
    .withIndex("by_user_event", (q) => q.eq("userId", userId).eq("eventId", eventId))
    // Newest copy: during a reset cleanup the retired copy is still there, and it sorts first.
    .order("desc").take(1).then((rows) => rows[0]);
  return found && !beforeReset(found, since) ? found : null;
}

function bumpCategory(counts: CategoryCount[], category: string, correct: boolean): CategoryCount[] {
  const next = counts.map((c) => ({ ...c }));
  const entry = next.find((c) => c.category === category);
  if (entry) {
    entry.answered += 1;
    if (correct) entry.correct += 1;
  } else {
    next.push({ category, answered: 1, correct: correct ? 1 : 0 });
  }
  return next;
}

/** Writes the batch into `userStats`: one insert (first answer) or one patch. */
async function writeStats(
  ctx: MutationCtx,
  userId: Id<"users">,
  base: Base,
  recorded: readonly { correct: boolean; category: string; ratingAfter: number }[],
  now: number,
): Promise<Pick<Doc<"userStats">, "rating" | "serverAnswered">> {
  if (!base.stats) {
    // A copy: the fold is not this batch's to change.
    const fold = base.folded ?? emptyFold();
    const next = { ...fold, byCategory: fold.byCategory.map((c) => ({ ...c })) };
    for (const a of recorded) foldAnswer(next, a);
    const row = statsFromFold(userId, next, now);
    await ctx.db.insert("userStats", row);
    return row;
  }
  const s = base.stats;
  let { streak, bestStreak, byCategory } = s;
  let correct = s.correct;
  for (const a of recorded) {
    streak = a.correct ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    if (a.correct) correct += 1;
    byCategory = bumpCategory(byCategory, a.category, a.correct);
  }
  const serverAnswered = serverCountOf(s) + recorded.length;
  const rating = recorded[recorded.length - 1]!.ratingAfter;
  await ctx.db.patch(s._id, {
    rating, answered: s.answered + recorded.length, serverAnswered, correct, streak, bestStreak,
    byCategory, updatedAt: now,
  });
  return { rating, serverAnswered };
}

/**
 * Scores a batch for `user`, in order. The caller has already checked the batch
 * size and who the user is.
 *
 * Per item: an `eventId` recorded before is `deduped` with its stored result
 * (even when its question has been archived since), and an unknown or archived
 * question is `rejected`, neither failing the batch. The legacy path checks the
 * question first, as `answers:answer` always did. What is left spends one `answer` rate-limit token each (a replay costs
 * none): the whole batch's worth in one call, or, when that is refused, one
 * item at a time so the longest prefix that fits is processed and the rest come
 * back `rate_limited`. Elo is sequential, so a refused item stops everything
 * after it. On the legacy path a refusal throws the limiter's own error
 * instead, which installed clients classify.
 *
 * Reads: the question and the replay lookup per item, the `userStats` row, the
 * rollups, and one `questionStats` row per distinct question recorded. Nothing reads the answer history, except once for a user who
 * has events but no `userStats` yet (`foldEvents`, bounded by `HISTORY_CAP`),
 * and only when something is recorded (or on the legacy path): a batch that
 * records nothing answers from `userStats`, or the newest event, instead.
 */
export async function submitAnswers(
  ctx: MutationCtx,
  user: Doc<"users">,
  items: readonly SubmitItem[],
  opts: { legacy?: boolean } = {},
): Promise<SubmitOutcome> {
  const userId = user._id;
  // Events retired by a pending reset are invisible to every read below.
  const since = historyStart(user);
  // Strictly after a pending reset, even within its millisecond, or the
  // reads that skip retired events would skip this one too.
  const now = since === undefined ? Date.now() : Math.max(Date.now(), since + 1);

  const questions = new Map<string, Doc<"questions"> | null>();
  await Promise.all([...new Set(items.map((i) => i.questionId))].map(async (publicId) => {
    const row = await ctx.db.query("questions")
      .withIndex("by_questionId", (q) => q.eq("questionId", publicId)).take(1).then((rows) => rows[0] ?? null);
    questions.set(publicId, row && row.status === "published" ? row : null);
  }));

  // Pass 1, reads only: settle every item that costs no token.
  const plan: Plan[] = [];
  const pendingByEvent = new Map<string, number>();
  for (const [i, item] of items.entries()) {
    const question = questions.get(item.questionId) ?? null;
    const twinOf = item.eventId === undefined ? undefined : pendingByEvent.get(item.eventId);
    if (item.eventId !== undefined && (item.eventId.length === 0 || item.eventId.length > EVENT_ID_MAX)) {
      plan.push({ kind: "done", result: { status: "rejected", reason: "invalid_event_id" } });
    } else if (opts.legacy && !question) {
      plan.push({ kind: "done", result: { status: "rejected", reason: "unknown_question" } });
    } else {
      // A replay is answered from its stored event, so it does not need the
      // question: one pruned since is still `deduped`. A twin of a pending
      // item has no stored event yet.
      const replayed = item.eventId === undefined || twinOf !== undefined
        ? null : await findReplay(ctx, userId, item.eventId, since);
      if (replayed) {
        plan.push({ kind: "done", result: {
          status: "deduped", correct: replayed.correct, ratingBefore: replayed.ratingBefore,
          ratingAfter: replayed.ratingAfter, delta: roundDelta(replayed.ratingBefore, replayed.ratingAfter),
        } });
      } else if (!question) {
        plan.push({ kind: "done", result: { status: "rejected", reason: "unknown_question" } });
      } else if (twinOf !== undefined) {
        plan.push({ kind: "twin", of: twinOf });
      } else {
        if (item.eventId !== undefined) pendingByEvent.set(item.eventId, i);
        plan.push({ kind: "pending", question });
      }
    }
  }

  // Pass 2: the rate limit, per item that would be recorded.
  const pending = plan.flatMap((p, i) => (p.kind === "pending" ? [i] : []));
  const limited = new Map<number, number>();
  if (pending.length > 0) {
    const whole = await rateLimiter.limit(ctx, "answer", {
      key: userId, count: pending.length, throws: opts.legacy ?? false,
    });
    if (!whole.ok) {
      let retryAfter = whole.retryAfter ?? 1000;
      let admitted = 0;
      for (; admitted < pending.length; admitted++) {
        const one = await rateLimiter.limit(ctx, "answer", { key: userId, throws: false });
        if (!one.ok) { retryAfter = one.retryAfter ?? retryAfter; break; }
      }
      for (const i of pending.slice(admitted)) limited.set(i, retryAfter);
    }
  }

  // Nothing to score: answer from the rollup (or the newest event) and write
  // nothing, so replays and empty batches stay cheap for every account.
  if (pending.length === 0 && !opts.legacy) {
    const results = plan.map((p) => (p as { kind: "done"; result: ItemResult }).result);
    return { results, ...(await currentState(ctx, userId, since)) };
  }

  // Pass 3: score the admitted items in order, appending each event.
  const base = await loadBase(ctx, userId, since);
  let { rating, count } = base;
  const results: ItemResult[] = [];
  const recorded: { correct: boolean; category: string; ratingAfter: number }[] = [];
  const scored: ScoredAnswer[] = [];
  const outcomes: QuestionOutcome[] = [];
  for (const [i, p] of plan.entries()) {
    const item = items[i]!;
    if (p.kind === "done") { results.push(p.result); continue; }
    if (p.kind === "twin") {
      const of = results[p.of]!;
      results.push(of.status === "recorded" ? { ...of, status: "deduped" } : of);
      continue;
    }
    const retryAfter = limited.get(i);
    if (retryAfter !== undefined) { results.push({ status: "rate_limited", retryAfter }); continue; }

    const { question } = p;
    const { correct } = grade(question, item.picked);
    const ratingBefore = rating;
    // A newcomer's rating is a placement guess (start 1000, K up to 224), not a
    // measure of skill, so their answers do not move a question (#33). The bar is
    // the histogram's: the player's server-scored count before this answer.
    const placed = count >= HISTOGRAM_MIN_ANSWERS;
    ({ rating } = scoreAnswer(ratingBefore, question.difficulty, correct, count));
    count += 1;
    await ctx.db.insert("answerEvents", {
      userId, questionId: question._id, category: question.category, difficulty: question.difficulty,
      correct, ratingBefore, ratingAfter: rating, createdAt: now,
      ...(item.eventId ? { eventId: item.eventId } : {}),
    });
    recorded.push({ correct, category: question.category, ratingAfter: rating });
    if (placed) outcomes.push({ questionId: question.questionId, difficulty: question.difficulty, correct, playerRating: ratingBefore });
    scored.push({
      questionId: question.questionId, correct, at: clampAt(item.answeredAt, now), ratingAfter: rating,
      ...(item.eventId ? { eventId: item.eventId } : {}),
    });
    // The actual move (the MIN_ELO floor can clip it), rounded like the dedupe paths.
    results.push({ status: "recorded", correct, ratingBefore, ratingAfter: rating, delta: roundDelta(ratingBefore, rating) });
  }

  // Then the rollups, once. `recordProgress` is not idempotent, so it gets only
  // what this call inserted, after the replay lookups above.
  if (recorded.length > 0) {
    const stats = await writeStats(ctx, userId, base, recorded, now);
    const progress = await recordProgress(ctx, userId, scored, now);
    await moveInHistogram(ctx, progress, slotFor(userId, stats), now);
    // The questions' own ratings (#33): one read and one write per touched question, from placed players only.
    await recordQuestionOutcomes(ctx, outcomes, now);
  }
  return { results, rating, serverAnswered: count };
}

/** A malformed batch: a client bug, not a per-item problem. */
export function tooManyItems(max: number): ConvexError<string> {
  return new ConvexError(`Too many answers in one batch (at most ${max}).`);
}
