import { ConvexError, v } from "convex/values";

import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { rateLimiter } from "./rateLimits";
import schema, { questionFields } from "./schema";
import { optionalUser, requireUserDoc } from "./access";
import {
  type CategoryCount, type Fold, beforeReset, foldAnswer, foldEvents, historyStart,
  rebuildMissingStats, recentHistory, roundDelta, statsFromFold, userEvents,
} from "./lib/history";
import { grade } from "../src/lib/quiz/core";
import { STARTING_ELO, scoreAnswer } from "../src/lib/quiz/elo";
import { serverCountOf } from "../src/lib/quiz/progress";

/**
 * Casual online reveal, available to guests too. This does not award Elo:
 * signed-in attempts still use the existing ordered, idempotent outbox.
 * A mutation makes this an explicit, nonreactive submission round-trip rather
 * than a subscribed query. It intentionally writes nothing; score writes stay
 * in the replayable outbox path. It does not commit a first pick or prevent cheating.
 * The public offline bank means these results are unsuitable for competition.
 */
export const reveal = mutation({
  args: { questionId: v.string(), picked: v.string() },
  returns: v.object({
    correct: v.boolean(), answer: v.string(), explanation: v.string(),
    source: questionFields.source,
  }),
  handler: async (ctx, args) => {
    const question = await ctx.db.query("questions")
      .withIndex("by_questionId", (q) => q.eq("questionId", args.questionId)).first();
    if (!question || question.status !== "published") {
      throw new ConvexError("Unknown question.");
    }
    if (!question.options.includes(args.picked)) {
      throw new ConvexError("Pick one of the offered options.");
    }
    return {
      ...grade(question, args.picked),
      explanation: question.explanation, source: question.source,
    };
  },
});

/**
 * Records one answered question and moves Elo — the only writer of both
 * (#3 + #4). The client computes nothing; the returned rating is truth and
 * the client reconciles its local cache to it.
 *
 * Event-sourced rating: the player's current rating is the latest event's
 * `ratingAfter` (STARTING_ELO when there are no events), so no rating column
 * is needed on `users` and replays can't drift it.
 *
 * The same mutation maintains `userStats` (#34): the materialized per-user
 * rollup every per-user read comes from. The event log is never scanned for
 * reads beyond point lookups.
 *
 * Guards:
 * - unknown or archived questions are rejected (client plays published only)
 * - same verdict within 5s of the previous event for the same question is a
 *   network retry: returns the previous result without inserting. A changed
 *   verdict (wrong then right) always records as a new event.
 * - an `eventId` that already exists for this user is an outbox replay of a
 *   mutation that succeeded on the server but whose response was lost on the
 *   way back: returns the stored result without inserting. Exact, no time
 *   window, and it suppresses the 5s rule below — a player who genuinely
 *   answered the same question twice offline would otherwise lose the second
 *   attempt at replay.
 */
export const answer = mutation({
  args: {
    questionId: v.string(),
    picked: v.string(),
    eventId: v.optional(v.string()),
  },
  returns: v.object({
    correct: v.boolean(), ratingBefore: v.number(), ratingAfter: v.number(),
    delta: v.number(), deduped: v.boolean(),
    // The account's server-scored answer count after this answer (#215).
    // Older clients ignore the extra field.
    serverAnswered: v.number(),
  }),
  handler: async (ctx, args) => {
    const user = await requireUserDoc(ctx);
    const userId = user._id;
    // Events retired by a pending reset are invisible to every read below.
    const since = historyStart(user);

    const question = await ctx.db
      .query("questions")
      .withIndex("by_questionId", (q) => q.eq("questionId", args.questionId))
      .take(1)
      .then((rows) => rows[0]);
    if (!question || question.status !== "published") {
      throw new ConvexError("Unknown question.");
    }

    if (args.eventId) {
      const replayed = await ctx.db
        .query("answerEvents")
        .withIndex("by_user_event", (q) =>
          q.eq("userId", userId).eq("eventId", args.eventId),
        )
        // Newest copy: during a reset cleanup the retired copy is still
        // there, and it sorts first.
        .order("desc")
        .take(1)
        .then((rows) => rows[0]);
      if (replayed && !beforeReset(replayed, since)) {
        return {
          correct: replayed.correct,
          ratingBefore: replayed.ratingBefore,
          ratingAfter: replayed.ratingAfter,
          delta: roundDelta(replayed.ratingBefore, replayed.ratingAfter),
          deduped: true,
          serverAnswered: await currentServerCount(ctx, userId, since),
        };
      }
    }

    const recent = await userEvents(ctx, userId, since).order("desc").take(1);
    const last = recent[0] ?? null;
    // Prefer the rollup: identical to the latest event for event-derived
    // users, and honors a seeded claim (lazy signup) that has no events yet.
    const stats = await ctx.db
      .query("userStats")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(1)
      .then((rows) => rows[0]);
    // Legacy imports could choose their Elo. Reset that untrusted baseline
    // once, before scoring the first answer that initializes serverAnswered.
    const legacySeed = stats?.seeded && stats.serverAnswered === undefined;
    const ratingBefore = legacySeed ? STARTING_ELO : stats?.rating ?? last?.ratingAfter ?? STARTING_ELO;

    const sameQuestion =
      last && last.questionId === question._id
        ? last
        : (
            await ctx.db
              .query("answerEvents")
              .withIndex("by_user_question", (q) =>
                q.eq("userId", userId).eq("questionId", question._id),
              )
              .order("desc")
              .take(1)
          )[0] ?? null;
    const lastSame = sameQuestion && !beforeReset(sameQuestion, since) ? sameQuestion : null;
    const { correct } = grade(question, args.picked);
    // Same outcome within 5s of the previous event for this question means a
    // network retry, not a new attempt — return the previous result without
    // inserting. A changed verdict (wrong then right) always records. Skipped
    // for outbox replays: their dedupe is the exact `eventId` lookup above,
    // and a player who answered the same question twice while offline (both
    // queued, both replayed seconds apart) would otherwise lose the second
    // attempt to this rule.
    if (
      !args.eventId &&
      lastSame &&
      Date.now() - lastSame.createdAt < 5000 &&
      lastSame.correct === correct
    ) {
      return {
        correct: lastSame.correct,
        ratingBefore: lastSame.ratingBefore,
        ratingAfter: lastSame.ratingAfter,
        delta: roundDelta(lastSame.ratingBefore, lastSame.ratingAfter),
        deduped: true,
        serverAnswered: await currentServerCount(ctx, userId, since),
      };
    }

    await rateLimiter.limit(ctx, "answer", { key: userId, throws: true });

    // Answers the server has already scored, for the placement K (#66, #120).
    // A user with events but no rollup (they predate userStats) counts their
    // events, folded once here and handed to `upsertStats` so the fold is not
    // paid twice; counting 0 would score their next answer as a brand new
    // player's.
    const folded = !stats && last ? await foldEvents(ctx, userId, since) : null;
    const answeredBefore = legacySeed
      ? 0
      : stats
        ? serverCountOf(stats)
        : folded?.answered ?? 0;
    const { rating } = scoreAnswer(
      ratingBefore,
      question.difficulty,
      correct,
      answeredBefore,
    );
    // Strictly after a pending reset, even within its millisecond, or the
    // reads that skip retired events would skip this one too.
    const now = since === undefined ? Date.now() : Math.max(Date.now(), since + 1);

    // Stats before the event insert: the first-answer fold must not include
    // this answer (it applies it itself), or it would count twice.
    await upsertStats(ctx, userId, since, {
      rating,
      correct,
      category: question.category,
      now,
    }, folded);

    await ctx.db.insert("answerEvents", {
      userId,
      questionId: question._id,
      category: question.category,
      difficulty: question.difficulty,
      correct,
      ratingBefore,
      ratingAfter: rating,
      createdAt: now,
      ...(args.eventId ? { eventId: args.eventId } : {}),
    });

    return {
      correct,
      ratingBefore,
      ratingAfter: rating,
      // The actual move (the MIN_ELO floor can clip it), rounded like the dedupe paths.
      delta: roundDelta(ratingBefore, rating),
      deduped: false,
      serverAnswered: answeredBefore + 1,
    };
  },
});

/**
 * The answers the server has scored for this account, as `answers.answer`
 * counts them for K: the rollup's `serverAnswered`, else the folded events of
 * an account that predates the rollup. Read-only.
 */
async function currentServerCount(
  ctx: MutationCtx,
  userId: Id<"users">,
  since: number | undefined,
): Promise<number> {
  const stats = await ctx.db
    .query("userStats")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(1)
    .then((rows) => rows[0]);
  if (stats) return serverCountOf(stats);
  return (await foldEvents(ctx, userId, since)).answered;
}

/** Current user's materialized rollup, or null before their first answer. */
export const myStats = query({
  args: {},
  returns: v.union(schema.doc("userStats"), v.null()),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    if (!userId) return null;
    const stats = await ctx.db
      .query("userStats")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(1)
      .then((rows) => rows[0]);
    return stats ?? null;
  },
});

/**
 * Builds the rollup on demand for users whose events predate userStats (so
 * /profile never falls back to device-only numbers while signed in). No-op
 * when stats exist or the user has never answered. Bounded fold, idempotent.
 */
export const ensureStats = mutation({
  args: {},
  returns: v.object({ created: v.boolean() }),
  handler: async (ctx) => {
    const user = await requireUserDoc(ctx);
    const created = await rebuildMissingStats(ctx, user._id, historyStart(user));
    return { created };
  },
});

/**
 * Distinct public questionIds the current user answered correctly.
 * Guests get []. Used on login to replace device-local completed ids when
 * the account already existed, so the existing account stays visible instead
 * of the guest's local list. One bounded read of the newest HISTORY_CAP
 * events (#65), then one lookup per distinct question.
 */
export const myCompleted = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    if (!userId) return [];
    const since = historyStart(await ctx.db.get(userId));
    const events = await recentHistory(ctx, userId, since);
    const correctIds = [...new Set(events.filter((e) => e.correct).map((e) => e.questionId))];
    const questions = await Promise.all(correctIds.map((id) => ctx.db.get(id)));
    return questions.flatMap((q) => (q ? [q.questionId] : []));
  },
});

/**
 * The caller's most recent attempts, newest first (both verdicts, capped).
 * Tiny docs, single bounded take. The profile derives its misses list from
 * this: most-recent verdict per question wins, so a later correct clears the
 * miss. Guests use the device-local recent ring instead.
 */
export const myRecent = query({
  args: {
    limit: v.optional(v.number()),
  },
  returns: v.array(v.object({
    questionId: v.string(), correct: v.boolean(), createdAt: v.number(),
  })),
  handler: async (ctx, args) => {
    const userId = await optionalUser(ctx);
    if (!userId) return [];
    const n = Math.min(Math.max(args.limit ?? 100, 1), 200);
    const since = historyStart(await ctx.db.get(userId));
    const events = await userEvents(ctx, userId, since).order("desc").take(n);
    const questions = await Promise.all(
      events.map((e) => ctx.db.get(e.questionId)),
    );
    return events.flatMap((e, i) => {
      const publicId = questions[i]?.questionId;
      return publicId
        ? [{ questionId: publicId, correct: e.correct, createdAt: e.createdAt }]
        : [];
    });
  },
});

/**
 * Maintains the per-user rollup transactionally with the event insert.
 * First call for a pre-stats user folds their existing events once (one
 * bounded read, then every later answer is O(1)). Streak counts the current
 * correct-in-a-row run; a wrong answer resets it.
 */
async function upsertStats(
  ctx: MutationCtx,
  userId: Id<"users">,
  since: number | undefined,
  answer: { rating: number; correct: boolean; category: string; now: number },
  /** The fold, when the caller already paid for it; only read if the rollup is missing. */
  alreadyFolded: Fold | null = null,
) {
  const existing = await ctx.db
    .query("userStats")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(1)
    .then((rows) => rows[0]);

  if (!existing) {
    const folded = alreadyFolded ?? (await foldEvents(ctx, userId, since));
    // A copy: the caller's fold is not this answer's to change.
    const withAnswer = foldAnswer(
      { ...folded, byCategory: folded.byCategory.map((c) => ({ ...c })) },
      { correct: answer.correct, category: answer.category, ratingAfter: answer.rating },
    );
    await ctx.db.insert("userStats", statsFromFold(userId, withAnswer, answer.now));
    return;
  }

  const streak = answer.correct ? existing.streak + 1 : 0;
  await ctx.db.patch(existing._id, {
    rating: answer.rating,
    answered: existing.answered + 1,
    serverAnswered: serverCountOf(existing) + 1,
    correct: existing.correct + (answer.correct ? 1 : 0),
    streak,
    bestStreak: Math.max(existing.bestStreak, streak),
    byCategory: bumpCategory(existing.byCategory, answer.category, answer.correct),
    updatedAt: answer.now,
  });
}

function bumpCategory(
  counts: CategoryCount[],
  category: string,
  correct: boolean,
): CategoryCount[] {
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
