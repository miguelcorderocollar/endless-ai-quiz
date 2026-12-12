/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import schema from "./schema";
import { doneIdsOf, historyOf, populationFromBuckets, populationOf, profileOf, recentOf } from "./lib/reads";
import { HISTOGRAM_SHARDS } from "./lib/rollups";
import { HISTOGRAM_BINS, bucketForRating, bucketRange } from "../src/lib/quiz/histogram";

/**
 * The profile and population reads on the rollups (#64): the same answers as
 * the event reads, from a constant number of documents, and nothing switches
 * before the backfill has finished. Fixtures are written straight into the
 * tables, as a deployment that predates the rollups holds them.
 */

const modules = import.meta.glob("./**/*.*s");
afterEach(() => { vi.useRealTimers(); });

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

/** A user with `events` past answers (question `i % QUESTIONS`, right unless `i % 3 === 0`) and a `userStats` row. */
async function seedUser(t: Test, questionIds: Id<"questions">[], events: number, over: { serverAnswered?: number; rating?: number } = {}) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {});
    let rating = 1000;
    for (let i = 0; i < events; i++) {
      const correct = i % 3 !== 0;
      const after = rating + (correct ? 2 : -3);
      await ctx.db.insert("answerEvents", {
        userId, questionId: questionIds[i % QUESTIONS]!, category: "concepts", difficulty: 1,
        correct, ratingBefore: rating, ratingAfter: after, createdAt: 1_000_000 + i * 1000, eventId: `${userId}-${i}`,
      });
      rating = after;
    }
    await ctx.db.insert("userStats", {
      userId, rating: over.rating ?? rating, answered: events, correct: 0, streak: 0, bestStreak: 0, byCategory: [], updatedAt: 1,
      serverAnswered: over.serverAnswered ?? events,
    });
    return userId;
  });
}

/** The done list of `seedUser(events)`: the questions whose first right answer came, in order. */
const doneOfSeed = (events: number) => [...new Set(
  Array.from({ length: events }, (_, i) => i).filter((i) => i % 3 !== 0).map((i) => publicId((i % QUESTIONS) + 1)),
)];

const backfill = async (t: Test) => {
  await t.mutation(internal.rollupsBackfill.start, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
};
const control = (t: Test) => t.run((ctx) => ctx.db.query("rollupBackfillRun").first());

type Counts = { reads: number; byTable: Record<string, number> };
/**
 * `ctx` with its db counting the documents read, per table: what a `get` or a
 * terminal `take`, `first`, `unique` or `collect` returns, which for an index
 * range is what Convex bills. convex-test enforces no limit, so this measures.
 */
function counted(ctx: QueryCtx): { ctx: QueryCtx; counts: Counts } {
  const counts: Counts = { reads: 0, byTable: {} };
  const read = (table: string, n: number) => {
    counts.reads += n;
    counts.byTable[table] = (counts.byTable[table] ?? 0) + n;
  };
  const wrapQuery = (table: string, q: object): object => new Proxy(q, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const out = (value as (...a: unknown[]) => unknown).apply(target, args);
        if (["withIndex", "order", "filter"].includes(String(prop))) return wrapQuery(table, out as object);
        if (["take", "first", "unique", "collect"].includes(String(prop))) {
          return (out as Promise<unknown>).then((r) => {
            read(table, Array.isArray(r) ? r.length : r ? 1 : 0);
            return r;
          });
        }
        throw new Error(`counted(): unexpected query method ${String(prop)}`);
      };
    },
  });
  const db = new Proxy(ctx.db, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as (...a: unknown[]) => unknown;
      if (prop === "query") return (table: string) => wrapQuery(table, target.query(table as never));
      if (prop === "get") {
        return async (...a: unknown[]) => {
          const r = await value.apply(target, a);
          read("get", r ? 1 : 0);
          return r;
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const wrapped = new Proxy(ctx, {
    get(target, prop) {
      if (prop === "db") return db;
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ctx: wrapped, counts };
}

/** Everything the profile reads for one user, under one counting ctx. */
const profileReads = (t: Test, userId: Id<"users">) => t.run(async (ctx) => {
  const c = counted(ctx);
  const done = await doneIdsOf(c.ctx, userId);
  const profile = await profileOf(c.ctx, userId, 100);
  const population = await populationOf(c.ctx, userId);
  const stats = await c.ctx.db.query("userStats").withIndex("by_user", (q) => q.eq("userId", userId)).take(1);
  return { done, profile, population, stats, counts: c.counts };
});

describe("before the backfill has finished", () => {
  it("reads the events, whatever the rollups hold", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 40);
    const authed = t.withIdentity({ subject: userId });
    // A rollup row that is not the history: only the newest answers (what #109 leaves for an account that predates it).
    await t.run((ctx) => ctx.db.insert("userProgress", {
      userId, doneIds: ["con-9999"], updatedAt: 1, recent: [],
      ratingSeries: { stride: 1, pending: 0, points: [{ at: 5, rating: 5 }] },
    }));
    const done = await authed.query(api.progress.doneIds, {});
    expect(done).not.toContain("con-9999");
    expect(done).toEqual(doneOfSeed(40));
    expect(await authed.query(api.answers.myCompleted, {})).toEqual(done);
    expect((await authed.query(api.stats.history, {})).length).toBe(40);
    expect(await authed.query(api.answers.myRecent, { limit: 200 })).toHaveLength(40);
  });

  it("keeps the old bounds exactly: 100 recent by default, 200 at most, 500 chart points", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 700);
    const authed = t.withIdentity({ subject: userId });
    expect(await authed.query(api.answers.myRecent, {})).toHaveLength(100);
    expect(await authed.query(api.answers.myRecent, { limit: 150 })).toHaveLength(150);
    expect(await authed.query(api.answers.myRecent, { limit: 1000 })).toHaveLength(200);
    expect(await authed.query(api.answers.myRecent, { limit: 0 })).toHaveLength(1);
    const history = await authed.query(api.stats.history, {});
    expect(history).toHaveLength(500);
    // Thinned, oldest first, from the whole log: it starts at the first answer and ends near the last.
    expect(history[0]).toEqual({ t: 1_000_000, r: 997 });
    expect(history[499]!.t).toBeGreaterThan(1_000_000 + 690 * 1000);
  });

  it("population is the exact scan: median is a player's rating, percentile counts players below", async () => {
    const { t, questionIds } = await setup();
    await seedUser(t, questionIds, 25, { rating: 700 });
    const mid = await seedUser(t, questionIds, 60, { rating: 1020 });
    await seedUser(t, questionIds, 22, { rating: 1300 });
    const authed = t.withIdentity({ subject: mid });
    const p = await authed.query(api.stats.population, {});
    expect(p).toMatchObject({ count: 3, median: 1020, percentile: 33, capped: false });
    expect(p.buckets[bucketForRating(700)]).toBe(1);
  });

  it("does not switch on a trial run, a resumed one or a stopped one, and does on a full run", async () => {
    const { t, questionIds } = await setup();
    for (let i = 0; i < 5; i++) await seedUser(t, questionIds, 4);
    await t.mutation(internal.rollupsBackfill.start, { limit: 3 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await control(t))?.completedAt).toBeUndefined();
    await t.mutation(internal.rollupsBackfill.start, { after: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await control(t))?.completedAt).toBeUndefined();
    // A full run that is stopped before its last step never gets there.
    await t.mutation(internal.rollupsBackfill.start, { perStep: 2 });
    expect(await t.mutation(internal.rollupsBackfill.stop, {})).toBe(true);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await control(t))?.completedAt).toBeUndefined();

    await backfill(t);
    expect((await control(t))?.completedAt).toBeGreaterThan(0);
  });

  it("setReady false stops a chain still running, so it cannot switch the reads on again", async () => {
    const { t, questionIds } = await setup();
    for (let i = 0; i < 5; i++) await seedUser(t, questionIds, 4);
    await t.mutation(internal.rollupsBackfill.start, { perStep: 2 });
    await t.mutation(internal.rollupsBackfill.setReady, { ready: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await control(t))?.completedAt).toBeUndefined();
    expect((await control(t))?.stopped).toBe(true);
    // Starting again clears the stop and the run completes as usual.
    await backfill(t);
    expect((await control(t))?.completedAt).toBeGreaterThan(0);
  });

  it("setReady turns the rollup reads on and back off without a redeploy", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 10);
    const authed = t.withIdentity({ subject: userId });
    expect(await t.mutation(internal.rollupsBackfill.setReady, { ready: true })).toBe(true);
    // Ready with no row built: the rollups are what is read, so an empty list.
    expect(await authed.query(api.answers.myCompleted, {})).toEqual([]);
    await t.mutation(internal.rollupsBackfill.setReady, { ready: false });
    expect(await authed.query(api.answers.myCompleted, {})).toEqual(doneOfSeed(10));
  });
});

describe("after the backfill", () => {
  it("answers every read as the events did, for old and new function names alike", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 60);
    const other = await seedUser(t, questionIds, 25);
    const authed = t.withIdentity({ subject: userId });
    const before = {
      done: await authed.query(api.answers.myCompleted, {}),
      history: await authed.query(api.stats.history, {}),
      recent: await authed.query(api.answers.myRecent, { limit: 50 }),
      population: await authed.query(api.stats.population, {}),
    };
    await backfill(t);

    expect(await authed.query(api.answers.myCompleted, {})).toEqual(before.done);
    expect(await authed.query(api.progress.doneIds, {})).toEqual(before.done);
    expect(await authed.query(api.stats.history, {})).toEqual(before.history);
    expect(await authed.query(api.answers.myRecent, { limit: 50 })).toEqual(before.recent);
    expect(await authed.query(api.progress.profile, {})).toEqual({
      history: before.history, recent: before.recent,
    });
    const population = await authed.query(api.stats.population, {});
    expect(await authed.query(api.stats.distribution, {})).toEqual(population);
    // Exact where the histogram is: the count and the bins.
    expect(population.count).toBe(before.population.count);
    expect(population.buckets).toEqual(before.population.buckets);
    expect(population.capped).toBe(false);
    void other;
  });

  it("keeps the 200-point series and the 50-attempt window bounded for a long history", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 450);
    const authed = t.withIdentity({ subject: userId });
    await backfill(t);
    const history = await authed.query(api.stats.history, {});
    expect(history.length).toBeLessThanOrEqual(200);
    expect(history.length).toBeGreaterThan(100);
    expect(history.map((p) => p.t)).toEqual([...history.map((p) => p.t)].sort((a, b) => a - b));
    // myRecent reads the rollup's window: 50, newest first, however large the limit.
    const recent = await authed.query(api.answers.myRecent, { limit: 200 });
    expect(recent).toHaveLength(50);
    expect(recent[0]!.createdAt).toBeGreaterThan(recent[1]!.createdAt);
    expect(await authed.query(api.answers.myRecent, { limit: 5 })).toHaveLength(5);
  });

  it("a profile read for a user with 5,000 events reads a constant number of documents", async () => {
    const { t, questionIds } = await setup();
    const small = await seedUser(t, questionIds, 30);
    const big = await seedUser(t, questionIds, 5_000);
    await backfill(t);

    const a = await profileReads(t, small);
    const b = await profileReads(t, big);
    expect(await t.run((ctx) => ctx.db.query("answerEvents").withIndex("by_user", (q) => q.eq("userId", big)).collect()))
      .toHaveLength(5_000);

    // Documents: the switch row, the user's one progress row (read by the done list and by the profile),
    // their one userStats row (population percentile and the totals) and the histogram's shards: one
    // small document per shard in use (#241), however many events or players there are.
    const shards = (await t.run((ctx) => ctx.db.query("ratingHistogram").collect())).length;
    expect(shards).toBeGreaterThan(0);
    expect(shards).toBeLessThanOrEqual(HISTOGRAM_SHARDS);
    expect(b.counts.reads).toBe(a.counts.reads);
    expect(b.counts.byTable).toEqual(a.counts.byTable);
    expect(b.counts.byTable).toEqual({ rollupBackfillRun: 3, userProgress: 2, ratingHistogram: shards, userStats: 2 });
    expect(b.counts.byTable.answerEvents).toBeUndefined();
    expect(b.counts.byTable.get).toBeUndefined();
    // Each query alone reads at most one userProgress, one userStats and the histogram's shards.
    for (const read of [
      (c: QueryCtx) => doneIdsOf(c, big),
      (c: QueryCtx) => historyOf(c, big),
      (c: QueryCtx) => recentOf(c, big, 100),
      (c: QueryCtx) => profileOf(c, big, 100),
      (c: QueryCtx) => populationOf(c, big),
    ]) {
      const one = await t.run(async (ctx) => {
        const c = counted(ctx);
        await read(c.ctx);
        return c.counts.byTable;
      });
      expect(one.userProgress ?? 0).toBeLessThanOrEqual(1);
      expect(one.userStats ?? 0).toBeLessThanOrEqual(1);
      expect(one.ratingHistogram ?? 0).toBeLessThanOrEqual(HISTOGRAM_SHARDS);
      expect(one.answerEvents).toBeUndefined();
    }
    // The same user before the switch scans their events (what this replaces).
    await t.mutation(internal.rollupsBackfill.setReady, { ready: false });
    const old = await profileReads(t, big);
    expect(old.counts.byTable.answerEvents).toBeGreaterThanOrEqual(5_000);
  });

  it("an account that predates the rollups and answered once before the backfill is not left with a partial profile", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 40);
    const authed = t.withIdentity({ subject: userId });
    // The #109 write path, run on an account with history: its progress row holds this one answer only.
    const results = await authed.mutation(api.answers.submitBatch, {
      items: [{ eventId: "late-1", questionId: publicId(1), picked: "yes", answeredAt: Date.now() }],
    });
    expect(results.results[0]!.status).toBe("recorded");
    const partial = await t.run((ctx) => ctx.db.query("userProgress").first());
    expect(partial?.ratingSeries.points).toHaveLength(1);
    // Before the backfill the profile still shows the whole history, not that row.
    const whole = [...doneOfSeed(40), publicId(1)].filter((id, i, all) => all.indexOf(id) === i);
    expect(await authed.query(api.progress.doneIds, {})).toEqual(whole);
    expect((await authed.query(api.progress.profile, {})).history).toHaveLength(41);
    await backfill(t);
    expect(await authed.query(api.progress.doneIds, {})).toEqual(whole);
    expect((await authed.query(api.progress.profile, {})).history).toHaveLength(41);
  });

  it("a new account that never answered reads empty from the rollups", async () => {
    const { t } = await setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    await backfill(t);
    const authed = t.withIdentity({ subject: userId });
    expect(await authed.query(api.progress.doneIds, {})).toEqual([]);
    expect(await authed.query(api.progress.profile, {})).toEqual({ history: [], recent: [] });
    expect(await authed.query(api.stats.distribution, {})).toMatchObject({ count: 0, median: null, percentile: null });
  });

  it("answers made after the switch show on the next read, and a reset empties it", async () => {
    const { t, questionIds } = await setup();
    const userId = await seedUser(t, questionIds, 5);
    const authed = t.withIdentity({ subject: userId });
    await backfill(t);
    await authed.mutation(api.answers.submitBatch, {
      items: [{ eventId: "after-1", questionId: publicId(30), picked: "yes", answeredAt: Date.now() }],
    });
    expect(await authed.query(api.progress.doneIds, {})).toContain(publicId(30));
    expect((await authed.query(api.progress.profile, {})).recent[0]).toMatchObject({ questionId: publicId(30), correct: true });
    await authed.mutation(api.users.resetProgress, {});
    expect(await authed.query(api.progress.doneIds, {})).toEqual([]);
    expect(await authed.query(api.progress.profile, {})).toEqual({ history: [], recent: [] });
  });

  it("population from the histogram: exact count and bins, the median and percentile placed inside their bin", async () => {
    const { t, questionIds } = await setup();
    await seedUser(t, questionIds, 25, { rating: 700 });
    const mid = await seedUser(t, questionIds, 60, { rating: 1020 });
    await seedUser(t, questionIds, 22, { rating: 1300 });
    await backfill(t);
    const p = await t.withIdentity({ subject: mid }).query(api.stats.population, {});
    // The old scan gave median 1020; the bin [1000, 1080) holds one player, so the estimate is its middle.
    expect(p).toMatchObject({ count: 3, median: 1040, percentile: 33, capped: false });
    expect(p.buckets[bucketForRating(700)]).toBe(1);
    expect(p.buckets[bucketForRating(1020)]).toBe(1);
    expect(p.buckets[bucketForRating(1300)]).toBe(1);
  });

  it("guests read nothing", async () => {
    const { t } = await setup();
    await backfill(t);
    expect(await t.query(api.progress.doneIds, {})).toEqual([]);
    expect(await t.query(api.progress.profile, {})).toEqual({ history: [], recent: [] });
    expect(await t.query(api.answers.myCompleted, {})).toEqual([]);
    expect(await t.query(api.stats.history, {})).toEqual([]);
    expect(await t.query(api.stats.population, {})).toMatchObject({ count: 0 });
  });
});

describe("populationFromBuckets", () => {
  const empty = () => new Array<number>(HISTOGRAM_BINS).fill(0);

  it("is empty for no players", () => {
    expect(populationFromBuckets(empty(), null)).toEqual({
      count: 0, median: null, buckets: empty(), percentile: null, capped: false,
    });
  });

  it("puts a lone player at percentile 0 and the median inside their bin", () => {
    const buckets = empty();
    const bin = bucketForRating(1234);
    buckets[bin] = 1;
    const p = populationFromBuckets(buckets, 1234);
    const [low, high] = bucketRange(bin);
    expect(p.count).toBe(1);
    expect(p.percentile).toBe(0);
    expect(p.median).toBeGreaterThanOrEqual(low);
    expect(p.median).toBeLessThan(high);
  });

  it("ranks by lower bins plus half the rest of the caller's own", () => {
    const buckets = empty();
    buckets[2] = 10; buckets[5] = 10; buckets[8] = 10; buckets[9] = 10;
    // Players in bins 2, 5 and 8 below a caller in bin 9: 30 + (10 - 1) / 2 of 40.
    expect(populationFromBuckets(buckets, bucketRange(9)[0]).percentile).toBe(Math.round((34.5 / 40) * 100));
    expect(populationFromBuckets(buckets, bucketRange(2)[0]).percentile).toBe(Math.round((4.5 / 40) * 100));
    // The caller outside the histogram has no percentile.
    expect(populationFromBuckets(buckets, null).percentile).toBeNull();
    // Median: index 20 of 40 sits in bin 8 (ranks 20 to 29), its first player.
    const median = populationFromBuckets(buckets, null).median!;
    expect(median).toBeGreaterThanOrEqual(bucketRange(8)[0]);
    expect(median).toBeLessThan(bucketRange(8)[1]);
  });

  it("does not mutate its input and sums to the count", () => {
    const buckets = empty();
    buckets[3] = 4; buckets[4] = 6;
    const p = populationFromBuckets(buckets, null);
    expect(p.buckets).toEqual(buckets);
    expect(p.buckets).not.toBe(buckets);
    expect(p.count).toBe(10);
  });
});
