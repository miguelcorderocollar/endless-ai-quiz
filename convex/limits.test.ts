/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { HISTORY_CAP, RESET_BATCH } from "./lib/history";
import { STARTING_ELO } from "../src/lib/quiz/elo";

/**
 * Transaction limits (#65). Convex caps a transaction's reads and writes and
 * allows one paginated query per query function, and convex-test enforces
 * neither, so these specs check the shape that keeps a function inside them
 * instead: a long history is read once and bounded, and deleted through
 * scheduled continuations that each touch one batch.
 *
 * 5,000 events is well past every batch (RESET_BATCH, the deletion cascade's
 * 100, the old 500-row pages) and the old fold's paging. The rows go in
 * through one `t.run`, so the suite stays fast.
 */

const modules = import.meta.glob("./**/*.*s");
afterEach(() => vi.useRealTimers());

const EVENTS = 5000;

const newTest = () => convexTest(schema, modules);
type Test = ReturnType<typeof newTest>;

async function setup() {
  const t = newTest();
  rateLimiterTest.register(t);
  const ids = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "heavy@example.com" });
    const sessionId = await ctx.db.insert("authSessions", { userId, expirationTime: Date.now() + 3_600_000 });
    const questionId = await ctx.db.insert("questions", {
      questionId: "con-lim", text: "Limits?", options: ["yes", "no", "maybe", "never"], answer: "yes",
      category: "concepts", difficulty: 1, explanation: "Fixture", source: { kind: "none" },
      tags: [], addedAt: "2026-01-01", status: "published", updatedAt: 1,
    });
    return { userId, sessionId, questionId };
  });
  const authed = t.withIdentity({ subject: `${ids.userId}|${ids.sessionId}` });
  return { t, authed, ...ids };
}

/** `count` events, a minute apart and in the past, every third one wrong. */
async function insertHistory(
  t: Test, userId: Id<"users">, questionId: Id<"questions">, count = EVENTS,
) {
  await t.run(async (ctx) => {
    const start = Date.now() - count * 60_000;
    let rating = STARTING_ELO;
    for (let i = 0; i < count; i++) {
      const correct = i % 3 !== 0;
      const after = rating + (correct ? 2 : -3);
      await ctx.db.insert("answerEvents", {
        userId, questionId, category: i % 2 ? "concepts" : "history", difficulty: 1, correct,
        ratingBefore: rating, ratingAfter: after, createdAt: start + i * 60_000,
      });
      rating = after;
    }
  });
}

const countEvents = (t: Test, userId: Id<"users">) =>
  t.run(async (ctx) => (await ctx.db.query("answerEvents")
    .withIndex("by_user", (q) => q.eq("userId", userId)).take(EVENTS + 10)).length);

describe("resetProgress", () => {
  it("resets a 5,000-event history at once and deletes it through continuation", async () => {
    vi.useFakeTimers();
    const { t, authed, userId, questionId } = await setup();
    await insertHistory(t, userId, questionId);
    await authed.mutation(api.answers.ensureStats, {});

    expect(await authed.mutation(api.users.resetProgress, {}))
      .toEqual({ events: RESET_BATCH, stats: 1, done: false });
    expect(await countEvents(t, userId)).toBe(EVENTS - RESET_BATCH);
    expect(await authed.query(api.users.resetStatus, {})).toEqual({ pending: true });

    // The rest is still in the table, but no read sees it any more.
    expect(await authed.query(api.answers.myStats, {})).toBeNull();
    expect(await authed.query(api.answers.myRecent, {})).toEqual([]);
    expect(await authed.query(api.answers.myCompleted, {})).toEqual([]);
    expect(await authed.query(api.stats.history, {})).toEqual([]);
    expect(await authed.mutation(api.answers.ensureStats, {})).toEqual({ created: false });

    // A new answer mid-cleanup scores as a fresh player's first, and survives it.
    const first = await authed.mutation(api.answers.answer, { questionId: "con-lim", picked: "yes", eventId: "fresh" });
    expect(first).toMatchObject({ ratingBefore: STARTING_ELO, deduped: false });
    expect(await authed.query(api.answers.myStats, {}))
      .toMatchObject({ answered: 1, serverAnswered: 1, correct: 1, streak: 1 });

    // One continuation deletes one batch, no more.
    await t.mutation(internal.users.continueReset, { userId });
    expect(await countEvents(t, userId)).toBe(EVENTS - 2 * RESET_BATCH + 1);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await countEvents(t, userId)).toBe(1);
    expect(await authed.query(api.users.resetStatus, {})).toEqual({ pending: false });
    expect(await authed.query(api.answers.myStats, {})).toMatchObject({ answered: 1 });
    expect(await authed.query(api.answers.myCompleted, {})).toEqual(["con-lim"]);
  });

  it("a second reset during the cleanup covers the newer answers too", async () => {
    vi.useFakeTimers();
    const { t, authed, userId, questionId } = await setup();
    await insertHistory(t, userId, questionId, RESET_BATCH * 3);
    await authed.mutation(api.users.resetProgress, {});
    await authed.mutation(api.answers.answer, { questionId: "con-lim", picked: "yes", eventId: "between" });
    vi.advanceTimersByTime(10);
    expect(await authed.mutation(api.users.resetProgress, {}))
      .toMatchObject({ stats: 1, done: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await countEvents(t, userId)).toBe(0);
    expect(await authed.query(api.users.resetStatus, {})).toEqual({ pending: false });
  });
});

describe("answers during a reset cleanup", () => {
  /** A pending reset: more than one batch of old events, then the reset. */
  async function pendingReset() {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ctx = await setup();
    await insertHistory(ctx.t, ctx.userId, ctx.questionId, RESET_BATCH * 3);
    return ctx;
  }

  it("scores a replay of a retired eventId once, then dedupes it", async () => {
    const { authed } = await pendingReset();
    const dup = { questionId: "con-lim", picked: "yes", eventId: "dup" };
    await authed.mutation(api.answers.answer, dup);
    vi.advanceTimersByTime(1000);
    expect(await authed.mutation(api.users.resetProgress, {})).toMatchObject({ done: false });
    vi.advanceTimersByTime(1000);
    // The pre-reset copy is still in the table: the replay counts as new...
    const first = await authed.mutation(api.answers.answer, dup);
    expect(first).toMatchObject({ deduped: false, ratingBefore: STARTING_ELO });
    // ...exactly once: the next replay finds the newest copy, not the retired one.
    const second = await authed.mutation(api.answers.answer, dup);
    expect(second).toEqual({ ...first, deduped: true });
    expect(await authed.query(api.answers.myStats, {})).toMatchObject({ answered: 1, rating: first.ratingAfter });
  });

  it("does not let a retired answer swallow the same answer within 5 s", async () => {
    const { authed } = await pendingReset();
    const again = { questionId: "con-lim", picked: "yes" };
    await authed.mutation(api.answers.answer, again);
    vi.advanceTimersByTime(1000);
    await authed.mutation(api.users.resetProgress, {});
    vi.advanceTimersByTime(1000);
    expect(await authed.mutation(api.answers.answer, again)).toMatchObject({ deduped: false });
    expect(await authed.query(api.answers.myStats, {})).toMatchObject({ answered: 1 });
  });
});

describe("delta", () => {
  it("reports the move the MIN_ELO floor allowed, not the raw Elo change", async () => {
    const { t, authed, userId } = await setup();
    await t.run((ctx) => ctx.db.insert("userStats", {
      // Against an 800 question a miss costs about 0.4 here, more than is left.
      userId, rating: 0.2, answered: 100, serverAnswered: 100, correct: 0, streak: 0, bestStreak: 0,
      byCategory: [], updatedAt: 1,
    }));
    const result = await authed.mutation(api.answers.answer, { questionId: "con-lim", picked: "no", eventId: "floor" });
    expect(result).toMatchObject({ correct: false, ratingBefore: 0.2, ratingAfter: 0, delta: -0.2 });
    // The replay reports the same number.
    expect(await authed.mutation(api.answers.answer, { questionId: "con-lim", picked: "no", eventId: "floor" }))
      .toEqual({ ...result, deduped: true });
  });
});

describe("account deletion", () => {
  it("deletes a user with 5,000 events through continuation", async () => {
    vi.useFakeTimers();
    const { t, authed, userId, questionId } = await setup();
    await insertHistory(t, userId, questionId);
    await authed.mutation(api.users.deleteAccount, {});
    // The request itself deletes nothing: every batch is its own transaction.
    expect(await countEvents(t, userId)).toBe(EVENTS);
    await t.mutation(internal.users.continueDeletion, { userId });
    expect(await countEvents(t, userId)).toBe(EVENTS - 100);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await countEvents(t, userId)).toBe(0);
    expect(await t.run((ctx) => ctx.db.get(userId))).toBeNull();
  });
});

describe("reads over a long history", () => {
  it("folds a legacy 5,000-event account on its first answer, keeping the placement count", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId, questionId } = await setup();
    await insertHistory(t, userId, questionId);
    const result = await authed.mutation(api.answers.answer, { questionId: "con-lim", picked: "yes", eventId: "next" });
    expect(result.deduped).toBe(false);
    // The fold count reaches upsertStats: a settled player, not a new one (#120).
    const stats = await authed.query(api.answers.myStats, {});
    expect(stats).toMatchObject({
      answered: EVENTS + 1, serverAnswered: EVENTS + 1, rating: result.ratingAfter,
    });
    expect(stats!.byCategory.reduce((n, c) => n + c.answered, 0)).toBe(EVENTS + 1);
  });

  it("serves history, myCompleted and the rebuild from one bounded read", async () => {
    const { t, authed, userId, questionId } = await setup();
    await insertHistory(t, userId, questionId);
    const history = await authed.query(api.stats.history, {});
    expect(history).toHaveLength(500);
    expect(history[0]!.t).toBeLessThan(history[499]!.t);
    expect(await authed.query(api.answers.myCompleted, {})).toEqual(["con-lim"]);
    expect(await authed.mutation(api.users.claimProgress, { rating: 3000, answered: 9, correct: 9 }))
      .toEqual({ seeded: false });
    expect(await authed.query(api.answers.myStats, {})).toMatchObject({
      // The newest event (i = 4999) is right and the one before it wrong.
      answered: EVENTS, serverAnswered: EVENTS, streak: 1,
      correct: EVENTS - Math.ceil(EVENTS / 3),
    });
    expect(HISTORY_CAP).toBeGreaterThan(EVENTS);
  });
});
