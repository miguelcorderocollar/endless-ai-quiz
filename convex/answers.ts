import { ConvexError, v } from "convex/values";

import { mutation, query } from "./_generated/server";
import schema, { questionFields } from "./schema";
import { optionalUser, requireUserDoc } from "./access";
import {
  beforeReset, historyStart, rebuildMissingStats, recentHistory, roundDelta, userEvents,
} from "./lib/history";
import { currentServerCount, submitAnswers, tooManyItems } from "./lib/submit";
import { grade } from "../src/lib/quiz/core";
import { SUBMIT_BATCH_MAX } from "../src/lib/answers/outboxCore";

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

/** What one answer of a batch came to. See `ItemResult` in `convex/lib/submit.ts`. */
const scoredFields = {
  correct: v.boolean(), ratingBefore: v.number(), ratingAfter: v.number(), delta: v.number(),
};
const itemResult = v.union(
  v.object({ status: v.union(v.literal("recorded"), v.literal("deduped")), eventId: v.string(), ...scoredFields }),
  v.object({
    status: v.literal("rejected"), eventId: v.string(),
    reason: v.union(v.literal("unknown_question"), v.literal("invalid_event_id")),
  }),
  v.object({ status: v.literal("rate_limited"), eventId: v.string(), retryAfter: v.number() }),
);

/**
 * Records a batch of answered questions and moves Elo (#109). The client sends
 * what it has queued, oldest first, at most `SUBMIT_BATCH_MAX` at a time, and
 * the server trusts none of it but the pick: it re-grades against the stored
 * answer and computes every rating itself, sequentially, in one transaction.
 *
 * - `recorded`: scored and appended. `deduped`: the `eventId` is already
 *   recorded (a replay whose first response was lost); the stored result comes
 *   back and nothing is written.
 * - `rejected`: an unknown or archived question, or a bad event id. One bad
 *   item never fails the batch, and the client settles it rather than retrying
 *   it forever (#57).
 * - `rate_limited`: not processed, because the per-user `answer` limit ran out
 *   at this item (one token per recorded answer; replays are free). Elo is
 *   sequential, so every later new item is limited too. Keep these and retry
 *   after `retryAfter` ms.
 *
 * `rating` is the account's rating after the batch, the one the client
 * reconciles to; `serverAnswered` is the count its K comes from (#215). It is
 * absent only when nothing was recorded for an account that has events but no
 * `userStats` row yet: the client keeps the count it has until a recorded batch.
 * A batch over the cap is a client bug and throws. The rollups (`userStats`,
 * `userProgress`, `ratingHistogram`) are written once per batch.
 */
export const submitBatch = mutation({
  args: {
    items: v.array(v.object({
      eventId: v.string(), questionId: v.string(), picked: v.string(), answeredAt: v.number(),
    })),
  },
  returns: v.object({
    results: v.array(itemResult), rating: v.number(), serverAnswered: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    const user = await requireUserDoc(ctx);
    if (args.items.length > SUBMIT_BATCH_MAX) throw tooManyItems(SUBMIT_BATCH_MAX);
    const outcome = await submitAnswers(ctx, user, args.items);
    return {
      // Each result carries its item's id, so a client matches by id and not by position.
      results: outcome.results.map((r, i) => ({ ...r, eventId: args.items[i]!.eventId })),
      rating: outcome.rating,
      ...(outcome.serverAnswered === undefined ? {} : { serverAnswered: outcome.serverAnswered }),
    };
  },
});

/**
 * One answered question, for installed clients that predate `submitBatch`:
 * a one-item batch with the answer-time wire format kept exactly (#3 + #4).
 * The client computes nothing; the returned rating is truth.
 *
 * Event-sourced rating: the player's current rating is the latest event's
 * `ratingAfter` (STARTING_ELO when there are no events) until `userStats`
 * exists, so replays can't drift it. `submitAnswers` maintains `userStats`,
 * `userProgress` and the histogram.
 *
 * Guards beyond the batch's:
 * - unknown or archived questions throw "Unknown question."
 * - without an `eventId`, the same verdict within 5s of the previous event for
 *   the same question is a network retry: returns the previous result without
 *   inserting. A changed verdict (wrong then right) always records as a new
 *   event. Clients that send an `eventId` skip this rule: their dedupe is the
 *   exact lookup, and a player who genuinely answered the same question twice
 *   offline would otherwise lose the second attempt at replay.
 * - an exhausted rate limit throws the limiter's error, which clients classify.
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
    // An empty id was never an id: those clients get the no-eventId path.
    const eventId = args.eventId || undefined;

    if (!eventId) {
      // The legacy retry window. Events retired by a pending reset are invisible to it.
      const since = historyStart(user);
      const question = await ctx.db.query("questions")
        .withIndex("by_questionId", (q) => q.eq("questionId", args.questionId)).take(1)
        .then((rows) => rows[0]);
      if (!question || question.status !== "published") throw new ConvexError("Unknown question.");
      const last = (await userEvents(ctx, userId, since).order("desc").take(1))[0] ?? null;
      const sameQuestion = last && last.questionId === question._id
        ? last
        : (await ctx.db.query("answerEvents")
            .withIndex("by_user_question", (q) => q.eq("userId", userId).eq("questionId", question._id))
            .order("desc").take(1))[0] ?? null;
      const lastSame = sameQuestion && !beforeReset(sameQuestion, since) ? sameQuestion : null;
      if (
        lastSame && Date.now() - lastSame.createdAt < 5000 &&
        lastSame.correct === grade(question, args.picked).correct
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
    }

    const { results, serverAnswered = 0 } = await submitAnswers(
      ctx, user, [{ questionId: args.questionId, picked: args.picked, eventId }],
      { legacy: true },
    );
    const result = results[0]!;
    if (result.status === "rejected") {
      throw new ConvexError(result.reason === "unknown_question" ? "Unknown question." : "Invalid event id.");
    }
    // Unreachable: the limiter threw. Refuse rather than report a score.
    if (result.status === "rate_limited") throw new ConvexError("Too many requests. Please wait a moment and try again.");
    const { status, ...scored } = result;
    return { ...scored, deduped: status === "deduped", serverAnswered };
  },
});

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
