/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { HISTORY_CAP } from "./lib/history";
import { DONE_IDS_MAX, HISTOGRAM_MIN_ANSWERS, getProgress, moveInHistogram, readHistogram, shardFor } from "./lib/rollups";
import { BACKFILL_READ_BUDGET, BACKFILL_USERS_PER_STEP } from "./rollupsBackfill";
import { bucketForRating } from "../src/lib/quiz/histogram";

/**
 * The rollup backfill (#111) and its check, against the in-memory backend. The
 * backfill is a chain of scheduled steps, so each spec runs it to the end with
 * `finishAllScheduledFunctions`, or drives single steps where the order of
 * events matters. Fixtures are written straight into the tables, the way a
 * deployment that predates the rollups holds them.
 */

const modules = import.meta.glob("./**/*.*s");
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const QUESTIONS = 30;
const publicId = (i: number) => `con-${String(i).padStart(4, "0")}`;

async function setup() {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const questionIds = await t.run(async (ctx) => {
    const ids: Id<"questions">[] = [];
    for (let i = 1; i <= QUESTIONS; i++) {
      ids.push(await ctx.db.insert("questions", {
        questionId: publicId(i), text: `Question ${i}?`, options: ["yes", "no"], answer: "yes",
        category: i % 2 ? "concepts" : "history", difficulty: 1 + (i % 4), explanation: "Fixture",
        source: { kind: "none" }, tags: [], addedAt: "2026-01-01", status: "published", updatedAt: 1,
      }));
    }
    return ids;
  });
  return { t, questionIds };
}
type Test = Awaited<ReturnType<typeof setup>>["t"];

type SeedOpts = {
  /** Events, oldest first. Question `i % QUESTIONS`, right unless the index is a multiple of 3. */
  events?: number;
  /** The stored `userStats`, as the user's deployment left it; absent: no row. */
  stats?: { serverAnswered?: number; rating?: number; seeded?: boolean };
  tag?: string;
  /** Skip these question indexes (to give two users different done lists). */
  offset?: number;
  /** A reset still cleaning up: events created at or before event `resetAfter` (0-based) are retired. */
  resetAfter?: number;
};

/** A user with a history written as an older deployment would have: events and a stats row, no rollups. */
async function seedUser(t: Test, questionIds: Id<"questions">[], opts: SeedOpts = {}) {
  const tag = opts.tag ?? Math.random().toString(36).slice(2, 8);
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      ...(opts.resetAfter !== undefined ? { progressResetAt: 1_000_000 + opts.resetAfter * 1000 } : {}),
    });
    let rating = 1000;
    for (let i = 0; i < (opts.events ?? 0); i++) {
      const correct = i % 3 !== 0;
      const after = rating + (correct ? 2 : -3);
      await ctx.db.insert("answerEvents", {
        userId, questionId: questionIds[((opts.offset ?? 0) + i) % QUESTIONS]!, category: "concepts", difficulty: 1,
        correct, ratingBefore: rating, ratingAfter: after, createdAt: 1_000_000 + i * 1000, eventId: `${tag}-${i}`,
      });
      rating = after;
    }
    if (opts.stats) {
      await ctx.db.insert("userStats", {
        userId, rating: opts.stats.rating ?? rating, answered: opts.events ?? 0, correct: 0, streak: 0, bestStreak: 0,
        byCategory: [], updatedAt: 1,
        ...(opts.stats.serverAnswered !== undefined ? { serverAnswered: opts.stats.serverAnswered } : {}),
        ...(opts.stats.seeded ? { seeded: true } : {}),
      });
    }
    return userId;
  });
}

const runBackfill = async (t: Test, args: { after?: number; limit?: number } = {}) => {
  await t.mutation(internal.rollupsBackfill.start, args);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
};
const check = (t: Test, args: { limit?: number; take?: number; budget?: number } = {}) =>
  t.action(internal.rollupsBackfill.check, args);
const progressOf = (t: Test, userId: Id<"users">) => t.run((ctx) => getProgress(ctx, userId));
const histogram = (t: Test) => t.run((ctx) => readHistogram(ctx));
/** `answers:myCompleted`'s fold of the user's events: correct questions, first answer first. */
const oldFold = (t: Test, userId: Id<"users">) => t.run(async (ctx) => {
  const events = await ctx.db.query("answerEvents").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
  const rows = await Promise.all([...new Set(events.filter((e) => e.correct).map((e) => e.questionId))].map((id) => ctx.db.get(id)));
  return rows.flatMap((q) => (q ? [q.questionId] : []));
});

describe("backfill", () => {
  it("builds each user's progress from their events and the histogram from who is eligible", async () => {
    const { t, questionIds } = await setup();
    const a = await seedUser(t, questionIds, { events: 40, stats: { serverAnswered: 40 } });
    const b = await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 }, offset: 7 });
    const c = await seedUser(t, questionIds, { events: 6, stats: { serverAnswered: 6 } });

    await runBackfill(t);

    for (const id of [a, b, c]) {
      const row = await progressOf(t, id);
      expect(row?.doneIds).toEqual(await oldFold(t, id));
      expect(row?.doneIds.length).toBe(new Set(row?.doneIds).size);
    }
    const rowA = (await progressOf(t, a))!;
    expect(rowA.recent).toHaveLength(40);
    expect(rowA.recent[0]).toMatchObject({ correct: false, eventId: expect.stringMatching(/-39$/) });
    expect(rowA.ratingSeries.points).toHaveLength(40);
    expect(rowA.histogramSlot).toEqual({ shard: shardFor(a), bucket: bucketForRating(1000 + 26 * 2 - 14 * 3) });
    // c has not answered enough to count; a and b have.
    expect((await progressOf(t, c))?.histogramSlot).toBeUndefined();
    const h = await histogram(t);
    expect(h.total).toBe(2);
    expect(h.buckets[bucketForRating(1000 + 26 * 2 - 14 * 3)]).toBeGreaterThanOrEqual(1);

    const report = await check(t);
    expect(report).toMatchObject({
      ok: true, users: 3, usersWithRows: 3, mismatches: 0, histogram: { compared: true, total: 2, eligible: 2, differingBins: [] },
    });
  });

  it("is idempotent: a second run changes nothing, even past the replay guard's 50 answers", async () => {
    const { t, questionIds } = await setup();
    // More than RECENT_MAX events: the guard in `applyAnswers` only sees the last
    // 50 eventIds, so a rebuild that appended to the stored row would add the
    // older answers again (extra series points) and this snapshot would differ.
    const users = [
      await seedUser(t, questionIds, { events: 60, stats: { serverAnswered: 60 } }),
      await seedUser(t, questionIds, { events: 55, stats: { serverAnswered: 55 }, offset: 5 }),
    ];
    await runBackfill(t);
    const snapshot = async () => ({
      rows: await Promise.all(users.map(async (u) => {
        const { _id, _creationTime, updatedAt, ...rest } = (await progressOf(t, u))!;
        void _id; void _creationTime; void updatedAt;
        return rest;
      })),
      histogram: await histogram(t),
    });
    const first = await snapshot();
    expect(first.rows[0]!.recent).toHaveLength(50);
    expect(first.rows[0]!.ratingSeries.points).toHaveLength(60);

    await runBackfill(t);
    expect(await snapshot()).toEqual(first);
    await runBackfill(t);
    expect(await snapshot()).toEqual(first);
    expect((await check(t)).ok).toBe(true);
  });

  it("a newer start supersedes the chain still running, which ends without rebuilding anyone", async () => {
    const { t, questionIds } = await setup();
    const users: Id<"users">[] = [];
    for (let i = 0; i < 4; i++) users.push(await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 } }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const first = await t.mutation(internal.rollupsBackfill.start, { perStep: 2 });
    const second = await t.mutation(internal.rollupsBackfill.start, { perStep: 2 });
    expect(second.run).toBe(first.run + 1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.filter((m) => m.includes("stopped (superseded"))).toHaveLength(1);
    expect(lines.filter((m) => m.startsWith("rollups backfill: done"))).toHaveLength(1);
    for (const u of users) expect(await progressOf(t, u)).not.toBeNull();
    expect((await check(t)).ok).toBe(true);
  });

  it("stops on request, before or in the middle of a run, and resumes with start", async () => {
    const { t, questionIds } = await setup();
    const users: Id<"users">[] = [];
    for (let i = 0; i < 6; i++) users.push(await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 } }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await t.mutation(internal.rollupsBackfill.stop, {})).toBe(false); // nothing running yet

    // Stop before the first step runs: it ends without touching a user.
    const { run } = await t.mutation(internal.rollupsBackfill.start, { perStep: 2 });
    expect(await t.mutation(internal.rollupsBackfill.stop, {})).toBe(true);
    expect(await t.mutation(internal.rollupsBackfill.stop, {})).toBe(false);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    for (const u of users) expect(await progressOf(t, u)).toBeNull();
    expect(log.mock.calls.map((c) => String(c[0])).some((m) => m.includes("stopped (stop requested)"))).toBe(true);

    // Stop in the middle: one step runs (two users), then the stop ends the chain.
    const second = await t.mutation(internal.rollupsBackfill.start, { perStep: 2 });
    expect(second.run).toBe(run + 1);
    const stepped = await t.mutation(internal.rollupsBackfill.step, { run: second.run, perStep: 2 });
    expect(stepped).toMatchObject({ done: false, stopped: false });
    await t.mutation(internal.rollupsBackfill.stop, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await progressOf(t, users[0]!)).not.toBeNull();
    expect(await progressOf(t, users[1]!)).not.toBeNull();
    expect(await progressOf(t, users[2]!)).toBeNull();

    // And start finishes the job.
    await runBackfill(t);
    for (const u of users) expect(await progressOf(t, u)).not.toBeNull();
    expect((await check(t)).ok).toBe(true);
  });

  it("start with a limit rebuilds only the first users, and check with a limit compares only them", async () => {
    const { t, questionIds } = await setup();
    const users: Id<"users">[] = [];
    for (let i = 0; i < 5; i++) users.push(await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 } }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await runBackfill(t, { limit: 2 });
    expect(await progressOf(t, users[0]!)).not.toBeNull();
    expect(await progressOf(t, users[1]!)).not.toBeNull();
    expect(await progressOf(t, users[2]!)).toBeNull();
    expect(log.mock.calls.map((c) => String(c[0])).some((m) => m.startsWith("rollups backfill: limit reached"))).toBe(true);

    expect(await check(t, { limit: 2 })).toMatchObject({ ok: true, users: 2, mismatches: 0 });
    expect(await check(t)).toMatchObject({ ok: false, users: 5, mismatches: 6 });
    // A limit that spans several steps stops exactly on it.
    await t.mutation(internal.rollupsBackfill.start, { limit: 4, perStep: 3 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await progressOf(t, users[3]!)).not.toBeNull();
    expect(await progressOf(t, users[4]!)).toBeNull();

    await expect(t.mutation(internal.rollupsBackfill.start, { limit: 0 })).rejects.toThrow(/positive integer/);
    await runBackfill(t);
    expect((await check(t)).ok).toBe(true);
  });

  it("continues across steps and stops when the users run out", async () => {
    const { t, questionIds } = await setup();
    const users: Id<"users">[] = [];
    for (let i = 0; i < 7; i++) users.push(await seedUser(t, questionIds, { events: 4 + i, stats: { serverAnswered: 4 + i } }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    // Two users a step: four steps for seven users, and the totals ride along.
    await t.mutation(internal.rollupsBackfill.step, { perStep: 2 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    for (const u of users) expect((await progressOf(t, u))?.doneIds).toEqual(await oldFold(t, u));
    const done = log.mock.calls.map((c) => String(c[0])).find((m) => m.startsWith("rollups backfill: done"));
    expect(done).toContain('"steps":4');
    expect(done).toContain('"users":7');
    expect(done).toContain('"rebuilt":7');
  });

  // The user count a multiple of the page size used to leave the last page
  // "full", so the chain asked for the next one and never ended.
  it.each([[2, 2], [4, 2], [6, 3], [1, 1]])("ends when the users are exactly %i, %i a step", async (count, perStep) => {
    const { t, questionIds } = await setup();
    for (let i = 0; i < count; i++) await seedUser(t, questionIds, { events: 22, stats: { serverAnswered: 22 } });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await t.mutation(internal.rollupsBackfill.start, { perStep });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const done = log.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith("rollups backfill: done"));
    expect(done).toHaveLength(1);
    expect(done[0]).toContain(`"users":${count}`);
    // One step per full page, plus the empty one that finds the end.
    expect(done[0]).toContain(`"steps":${count / perStep + 1}`);
    expect(await check(t, { take: perStep })).toMatchObject({ ok: true, users: count });
  });

  it("stops a step after the user that crosses the read budget, and resumes from there", async () => {
    const { t, questionIds } = await setup();
    const users: Id<"users">[] = [];
    for (let i = 0; i < 5; i++) users.push(await seedUser(t, questionIds, { events: 30, stats: { serverAnswered: 30 } }));

    // Each user reads 30 events plus the (shared) question lookups: a budget of 40 passes after user 1 (30 + 30 lookups).
    const first = await t.mutation(internal.rollupsBackfill.step, { budget: 40 });
    expect(first.done).toBe(false);
    expect(first.totals.users).toBe(1);
    expect(await progressOf(t, users[0]!)).not.toBeNull();
    expect(await progressOf(t, users[1]!)).toBeNull();

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    for (const u of users) expect(await progressOf(t, u)).not.toBeNull();
    expect((await check(t)).ok).toBe(true);
  });

  it("does not take a budget stop on the last user of a full page for the end", async () => {
    const { t, questionIds } = await setup();
    for (let i = 0; i < 2; i++) await seedUser(t, questionIds, { events: 30, stats: { serverAnswered: 30 } });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    // User 1 reads 60 (30 events + 30 lookups), user 2 reads 30: the budget is crossed on user 2, the last of the page.
    const first = await t.mutation(internal.rollupsBackfill.step, { perStep: 2, budget: 80 });
    expect(first).toMatchObject({ done: false, totals: { users: 2 } });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const done = log.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith("rollups backfill: done"));
    expect(done).toHaveLength(1);
    expect(done[0]).toContain('"users":2');
    // The check meets the same page shape and ends too.
    expect(await check(t, { take: 2, budget: 80 })).toMatchObject({ ok: true, users: 2 });
  });

  it("is kept current by the write path: an answer before or after the backfill is counted once", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, { events: 24, stats: { serverAnswered: 24 } });
    const authed = t.withIdentity({ subject: userId });

    // An answer lands before the backfill reaches the user: the write path
    // creates a one-answer row (the account had none), then the rebuild
    // replaces it with the whole history, that answer included.
    await authed.mutation(api.answers.submitBatch, { items: [{ eventId: "live-1", questionId: publicId(2), picked: "yes", answeredAt: Date.now() }] });
    expect((await progressOf(t, userId))?.recent).toHaveLength(1);
    await runBackfill(t);
    expect((await progressOf(t, userId))?.recent).toHaveLength(25);
    expect((await check(t)).ok).toBe(true);

    // And one after: appended once, never re-folded.
    await authed.mutation(api.answers.submitBatch, { items: [{ eventId: "live-2", questionId: publicId(5), picked: "yes", answeredAt: Date.now() }] });
    expect((await progressOf(t, userId))?.recent).toHaveLength(26);
    await runBackfill(t);
    const row = (await progressOf(t, userId))!;
    expect(row.recent).toHaveLength(26);
    expect(row.recent.filter((r) => r.eventId === "live-2")).toHaveLength(1);
    expect((await check(t)).ok).toBe(true);
    // The first answer of the account's history moved it into the histogram once.
    expect((await histogram(t)).total).toBe(1);
  });

  it("treats legacy accounts like the population query does", async () => {
    const { t, questionIds } = await setup();
    const noStats = await seedUser(t, questionIds, { events: 30 });
    const noServerCount = await seedUser(t, questionIds, { events: 30, stats: {} });
    const seededOnly = await seedUser(t, questionIds, { events: 0, stats: { seeded: true } });
    const eligibleNoEvents = await seedUser(t, questionIds, { events: 0, stats: { serverAnswered: 50, rating: 1300 } });
    const nothing = await seedUser(t, questionIds, {});
    const deleting = await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 } });
    await t.run((ctx) => ctx.db.patch(deleting, { deletionStartedAt: 5 }));

    await runBackfill(t);

    // Events without stats: progress from the events, outside the histogram.
    expect((await progressOf(t, noStats))?.doneIds.length).toBeGreaterThan(0);
    expect((await progressOf(t, noStats))?.histogramSlot).toBeUndefined();
    // Stats without `serverAnswered`: not eligible, whatever `answered` says.
    expect((await progressOf(t, noServerCount))?.histogramSlot).toBeUndefined();
    // Stats and no events: no row unless eligible, and then an empty one that holds the slot.
    expect(await progressOf(t, seededOnly)).toBeNull();
    expect(await progressOf(t, nothing)).toBeNull();
    const empty = (await progressOf(t, eligibleNoEvents))!;
    expect(empty.doneIds).toEqual([]);
    expect(empty.histogramSlot).toEqual({ shard: shardFor(eligibleNoEvents), bucket: bucketForRating(1300) });
    // An account being deleted is the deletion's: untouched.
    expect(await progressOf(t, deleting)).toBeNull();
    expect((await histogram(t)).total).toBe(1);
    expect(await check(t)).toMatchObject({ ok: true, mismatches: 0, histogram: { total: 1, eligible: 1 } });
  });

  it("leaves out events whose question is gone, as the old reads do", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, { events: 12, stats: { serverAnswered: 12 } });
    await t.run((ctx) => ctx.db.delete(questionIds[1]!));
    await runBackfill(t);
    const row = (await progressOf(t, userId))!;
    expect(row.doneIds).not.toContain(publicId(2));
    expect(row.doneIds).toEqual(await oldFold(t, userId));
    expect(row.ratingSeries.points.length + row.ratingSeries.pending).toBe(row.recent.length);
    expect((await check(t)).ok).toBe(true);
  });

  it("moves a user out of the histogram when they are no longer eligible, without drift", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 } });
    await runBackfill(t);
    expect((await histogram(t)).total).toBe(1);

    await t.run(async (ctx) => {
      const stats = await ctx.db.query("userStats").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
      await ctx.db.patch(stats!._id, { serverAnswered: HISTOGRAM_MIN_ANSWERS - 1 });
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runBackfill(t);
    expect((await histogram(t)).total).toBe(0);
    expect((await progressOf(t, userId))?.histogramSlot).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("never writes a histogram slot around moveInHistogram", async () => {
    // A row whose recorded slot was written directly is a drift the histogram
    // reports when it is moved: the backfill leaves the slot to moveInHistogram.
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, { events: 25, stats: { serverAnswered: 25 } });
    await runBackfill(t);
    const before = (await progressOf(t, userId))!.histogramSlot;
    await runBackfill(t);
    expect((await progressOf(t, userId))!.histogramSlot).toEqual(before);
    expect((await histogram(t)).total).toBe(1);
    // moveInHistogram with the stored slot again is a no-op, the same call the backfill makes.
    const moved = await t.run(async (ctx) => {
      const p = (await getProgress(ctx, userId))!;
      await moveInHistogram(ctx, p, p.histogramSlot ?? null, 1);
      return readHistogram(ctx);
    });
    expect(moved.total).toBe(1);
  });

  it("folds only the events after a pending reset, and the check agrees", async () => {
    const { t, questionIds } = await setup();
    // 30 events; a reset that has not finished cleaning up retired the first 15.
    const userId = await seedUser(t, questionIds, { events: 30, stats: { serverAnswered: 30 }, resetAfter: 14 });
    await runBackfill(t);
    const row = (await progressOf(t, userId))!;
    expect(row.recent).toHaveLength(15);
    expect(row.recent.at(-1)?.eventId).toMatch(/-15$/);
    expect(row.ratingSeries.points).toHaveLength(15);
    const live = await t.run(async (ctx) => {
      const user = await ctx.db.get(userId);
      const events = await ctx.db.query("answerEvents").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
      return events.filter((e) => e.createdAt > user!.progressResetAt!);
    });
    expect(live).toHaveLength(15);
    expect(row.doneIds).toHaveLength(new Set(live.filter((e) => e.correct).map((e) => e.questionId)).size);
    expect(await check(t)).toMatchObject({ ok: true, mismatches: 0 });
  });

  it("caps the done list at DONE_IDS_MAX like the writer", () => {
    // The ceiling is the writer's (`applyAnswers`, covered in rollups.test.ts); the check cuts the old fold at it.
    expect(DONE_IDS_MAX).toBe(5_000);
    expect(BACKFILL_READ_BUDGET + HISTORY_CAP).toBeLessThan(32_000 - 2_000);
    expect(BACKFILL_USERS_PER_STEP).toBeGreaterThan(0);
  });
});

describe("check", () => {
  async function backfilled() {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, { events: 30, stats: { serverAnswered: 30 } });
    const other = await seedUser(t, questionIds, { events: 22, stats: { serverAnswered: 22 }, offset: 3 });
    await runBackfill(t);
    return { t, userId, other, questionIds };
  }

  it("reports nothing on a clean deployment and writes nothing", async () => {
    const { t } = await backfilled();
    const before = await t.run(async (ctx) => ({
      progress: await ctx.db.query("userProgress").collect(), histogram: await ctx.db.query("ratingHistogram").collect(),
    }));
    expect(await check(t)).toMatchObject({ ok: true, users: 2, mismatches: 0, samples: [] });
    expect(await t.run(async (ctx) => ({
      progress: await ctx.db.query("userProgress").collect(), histogram: await ctx.db.query("ratingHistogram").collect(),
    }))).toEqual(before);
  });

  it("finds a done list that differs from the fold, missing or extra", async () => {
    const { t, userId, other } = await backfilled();
    await t.run(async (ctx) => {
      const p = (await getProgress(ctx, userId))!;
      await ctx.db.patch(p._id, { doneIds: [...p.doneIds.slice(1), "con-9999"] });
      const q = (await getProgress(ctx, other))!;
      await ctx.db.patch(q._id, { doneIds: q.doneIds.slice(0, -2) });
    });
    const report = await check(t);
    expect(report.ok).toBe(false);
    expect(report.mismatches).toBe(2);
    expect(report.samples.map((s) => s.kind)).toEqual(["done-ids", "done-ids"]);
    expect(report.samples.find((s) => s.userId === userId)?.detail).toMatch(/missing 1 .*extra 1 \[con-9999\]/);
  });

  it("finds a missing row, a wrong recent list, a wrong series and a wrong slot", async () => {
    const { t, userId, other } = await backfilled();
    await t.run(async (ctx) => {
      await ctx.db.delete((await getProgress(ctx, other))!._id);
      const p = (await getProgress(ctx, userId))!;
      await ctx.db.patch(p._id, {
        recent: p.recent.slice(1),
        ratingSeries: { ...p.ratingSeries, points: p.ratingSeries.points.slice(1) },
        histogramSlot: { shard: 0, bucket: 0 },
      });
    });
    const kinds = (await check(t)).samples.map((s) => `${s.userId === userId ? "a" : "b"}:${s.kind}`).sort();
    expect(kinds).toEqual(["a:recent", "a:series", "a:slot", "b:no-progress", "b:slot"]);
  });

  it("compares the histogram's bins with the eligible users' slots", async () => {
    const { t } = await backfilled();
    await t.run(async (ctx) => {
      const h = (await ctx.db.query("ratingHistogram").collect())[0]!;
      const buckets = [...h.buckets];
      const full = buckets.findIndex((n) => n > 0);
      buckets[full] = buckets[full]! - 1;
      buckets[(full + 1) % buckets.length] = buckets[(full + 1) % buckets.length]! + 1;
      await ctx.db.patch(h._id, { buckets });
    });
    const report = await check(t);
    expect(report.ok).toBe(false);
    expect(report.mismatches).toBe(0);
    expect(report.histogram.differingBins.length).toBe(2);
    expect(report.histogram.total).toBe(report.histogram.eligible);
  });

  it("pages through users, and a sample leaves the histogram alone", async () => {
    const { t, questionIds } = await setup();
    for (let i = 0; i < 5; i++) await seedUser(t, questionIds, { events: 21 + i, stats: { serverAnswered: 21 + i } });
    await runBackfill(t);
    expect(await check(t, { take: 2 })).toMatchObject({ ok: true, users: 5 });
    const sampled = await check(t, { limit: 3 });
    expect(sampled).toMatchObject({ ok: true, users: 3, histogram: { compared: false, differingBins: [] } });
    expect(sampled.histogram.total).toBe(5);
    // A budget below one user's reads still makes progress, one user a page.
    expect(await check(t, { budget: 1 })).toMatchObject({ ok: true, users: 5 });
  });

  it("is not part of the public API: every function is internal", () => {
    expect(Object.keys(api)).not.toContain("rollupsBackfill");
  });
});
