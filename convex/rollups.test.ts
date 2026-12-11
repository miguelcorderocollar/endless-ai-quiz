/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { getDocumentSize } from "convex/values";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  HISTOGRAM_MIN_ANSWERS, RECENT_MAX, SERIES_MAX_POINTS, type RatingSeries, type ScoredAnswer,
  appendRating, applyAnswers, emptyProgress, emptySeries, getProgress, moveInHistogram,
  readHistogram, recordProgress, removeRollups, shardFor, slotFor,
} from "./lib/rollups";
import { HISTOGRAM_BINS, bucketForRating } from "../src/lib/quiz/histogram";

/**
 * The rollup documents (#108): `userProgress` and `ratingHistogram`. Nothing
 * on the answer path writes them yet (#109 does), so these specs drive the
 * helpers directly against the in-memory backend, schema validation included.
 */

const modules = import.meta.glob("./**/*.*s");

function setup() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  return t;
}

const publicId = (i: number) => `con-${String(i).padStart(4, "0")}`;
const answer = (i: number, over: Partial<ScoredAnswer> = {}): ScoredAnswer => ({
  questionId: publicId(i), correct: true, at: 1_000 + i, ratingAfter: 1_000 + i, ...over,
});

describe("rating series", () => {
  it("keeps every point until the cap, then halves and doubles the stride", () => {
    let s: RatingSeries = emptySeries();
    for (let i = 1; i <= SERIES_MAX_POINTS; i++) s = appendRating(s, { at: i, rating: i });
    expect(s).toMatchObject({ stride: 1, pending: 0 });
    expect(s.points).toHaveLength(SERIES_MAX_POINTS);

    s = appendRating(s, { at: 201, rating: 201 });
    expect(s.stride).toBe(2);
    expect(s.points).toHaveLength(SERIES_MAX_POINTS / 2);
    // Kept points sit on the new stride: answers 2, 4, …, 200; 201 is pending.
    expect(s.points.map((p) => p.rating).slice(0, 3)).toEqual([2, 4, 6]);
    expect(s.points.at(-1)?.rating).toBe(200);
    expect(s.pending).toBe(1);

    s = appendRating(s, { at: 202, rating: 202 });
    expect(s.points.at(-1)?.rating).toBe(202);
    expect(s.pending).toBe(0);
  });

  it("never passes the cap and stays evenly spaced over a long career", () => {
    let s = emptySeries();
    for (let i = 1; i <= 25_000; i++) {
      s = appendRating(s, { at: i, rating: i });
      expect(s.points.length).toBeLessThanOrEqual(SERIES_MAX_POINTS);
    }
    const gaps = new Set(s.points.slice(1).map((p, i) => p.rating - s.points[i]!.rating));
    expect([...gaps]).toEqual([s.stride]);
    // Every answer is a point or pending: nothing is lost from the count.
    expect(s.points.at(-1)!.rating + s.pending).toBe(25_000);
  });
});

describe("applyAnswers", () => {
  it("is the old done fold: correct once stays done, a miss adds nothing", () => {
    const p = applyAnswers(emptyProgress(), [
      answer(1), answer(2, { correct: false }), answer(1, { correct: false }), answer(3), answer(1),
    ]);
    expect(p.doneIds).toEqual(["con-0001", "con-0003"]);
    expect(p.recent.map((r) => r.questionId)).toEqual(["con-0001", "con-0003", "con-0001", "con-0002", "con-0001"]);
    expect(p.ratingSeries.points).toHaveLength(5);
  });

  it("keeps the newest RECENT_MAX answers and leaves its input alone", () => {
    const before = emptyProgress();
    const p = applyAnswers(before, Array.from({ length: 80 }, (_, i) => answer(i)));
    expect(p.recent).toHaveLength(RECENT_MAX);
    expect(p.recent[0]!.questionId).toBe(publicId(79));
    expect(before).toEqual(emptyProgress());
  });
});

describe("userProgress", () => {
  it("is created by the first record and patched by the next", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const first = await t.run((ctx) => recordProgress(ctx, userId, [answer(1), answer(2, { correct: false })], 10));
    expect(first).toMatchObject({ userId, doneIds: ["con-0001"], updatedAt: 10 });
    expect(first.recent).toHaveLength(2);

    const second = await t.run((ctx) => recordProgress(ctx, userId, [answer(2), answer(3)], 20));
    expect(second._id).toBe(first._id);
    expect(second).toMatchObject({ doneIds: ["con-0001", "con-0002", "con-0003"], updatedAt: 20 });
    expect(second.ratingSeries.points.map((p) => p.rating)).toEqual([1001, 1002, 1002, 1003]);
    expect(await t.run((ctx) => ctx.db.query("userProgress").collect())).toHaveLength(1);
  });

  it("a maximal document (2,100 done, 200 points, 50 recent) is under 64 KB", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const stored = await t.run(async (ctx) => {
      await ctx.db.insert("userProgress", {
        userId,
        doneIds: Array.from({ length: 2_100 }, (_, i) => publicId(i)),
        ratingSeries: {
          stride: 1_024, pending: 1_023,
          // Full-precision floats and millisecond timestamps: the widest a point gets.
          points: Array.from({ length: SERIES_MAX_POINTS }, (_, i) => ({ at: 1_765_000_000_000 + i, rating: 1_234.567_891_234 + i })),
        },
        recent: Array.from({ length: RECENT_MAX }, (_, i) => ({ questionId: publicId(i), correct: i % 2 === 0, at: 1_765_000_000_000 + i })),
        histogramSlot: { shard: 0, bucket: HISTOGRAM_BINS - 1 },
        updatedAt: 1_765_000_000_000,
      });
      return (await getProgress(ctx, userId))!;
    });
    const bytes = getDocumentSize(stored);
    console.log(`maximal userProgress: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB) of a 65,536-byte budget`);
    expect(bytes).toBeLessThan(64 * 1024);
  });
});

describe("ratingHistogram", () => {
  const eligible = (rating: number) => ({ rating, serverAnswered: HISTOGRAM_MIN_ANSWERS });

  it("counts only players past the minimum answers", () => {
    expect(slotFor("u", { rating: 1500, serverAnswered: HISTOGRAM_MIN_ANSWERS - 1 })).toBeNull();
    expect(slotFor("u", eligible(1500))).toEqual({ shard: 0, bucket: bucketForRating(1500) });
    // Sharding is deterministic and in range.
    expect(shardFor("k57abc", 4)).toBe(shardFor("k57abc", 4));
    expect(shardFor("k57abc", 4)).toBeGreaterThanOrEqual(0);
    expect(shardFor("k57abc", 4)).toBeLessThan(4);
  });

  it("is created on the first entry, then moves a player between bins and out", async () => {
    const t = setup();
    const [a, b] = await t.run(async (ctx) => [await ctx.db.insert("users", {}), await ctx.db.insert("users", {})]);
    const enter = (userId: Id<"users">, slot: ReturnType<typeof slotFor>) => t.run(async (ctx) => {
      const p = await recordProgress(ctx, userId, [], 1);
      await moveInHistogram(ctx, p, slot, 1);
      return readHistogram(ctx);
    });

    // Not eligible yet: nothing is written.
    expect((await enter(a, slotFor(a, { rating: 1500, serverAnswered: 5 }))).total).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("ratingHistogram").collect())).toHaveLength(0);

    let h = await enter(a, slotFor(a, eligible(1500)));
    expect(h.total).toBe(1);
    expect(h.buckets[bucketForRating(1500)]).toBe(1);
    h = await enter(b, slotFor(b, eligible(1500)));
    expect(h.buckets[bucketForRating(1500)]).toBe(2);

    // A rating move inside a bin writes nothing; across bins it moves the count.
    const docBefore = await t.run((ctx) => ctx.db.query("ratingHistogram").first());
    h = await enter(a, slotFor(a, eligible(1510)));
    expect((await t.run((ctx) => ctx.db.query("ratingHistogram").first()))!.updatedAt).toBe(docBefore!.updatedAt);
    h = await enter(a, slotFor(a, eligible(1900)));
    expect(h.buckets[bucketForRating(1500)]).toBe(1);
    expect(h.buckets[bucketForRating(1900)]).toBe(1);
    expect(h.total).toBe(2);
    expect(await t.run((ctx) => getProgress(ctx, a))).toMatchObject({
      histogramSlot: { shard: 0, bucket: bucketForRating(1900) },
    });

    // Leaving: the slot is cleared and the count drops.
    h = await enter(a, null);
    expect(h.total).toBe(1);
    expect((await t.run((ctx) => getProgress(ctx, a)))!.histogramSlot).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query("ratingHistogram").collect())).toHaveLength(1);
  });

  it("a recorded slot on another shard is left, so raising the shard count is safe", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const h = await t.run(async (ctx) => {
      const p = await recordProgress(ctx, userId, [], 1);
      await moveInHistogram(ctx, p, { shard: 3, bucket: 5 }, 1);
      await moveInHistogram(ctx, (await getProgress(ctx, userId))!, { shard: 0, bucket: 5 }, 2);
      return {
        all: await readHistogram(ctx),
        shards: (await ctx.db.query("ratingHistogram").collect()).map((d) => [d.shard, d.total]),
      };
    });
    expect(h.all.total).toBe(1);
    expect(h.shards.sort()).toEqual([[0, 1], [3, 0]]);
  });
});

describe("cleanup", () => {
  it("a progress reset drops the rollup and the histogram slot", async () => {
    const t = setup();
    const userId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {});
      const p = await recordProgress(ctx, userId, [answer(1)], 1);
      await moveInHistogram(ctx, p, { shard: 0, bucket: 7 }, 1);
      return userId;
    });
    await t.withIdentity({ subject: userId }).mutation(api.users.resetProgress, {});
    expect(await t.run((ctx) => getProgress(ctx, userId))).toBeNull();
    expect((await t.run((ctx) => readHistogram(ctx))).total).toBe(0);
    // Idempotent.
    await t.run((ctx) => removeRollups(ctx, userId));
  });
});
