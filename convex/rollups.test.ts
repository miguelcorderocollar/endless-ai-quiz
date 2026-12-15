/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { getDocumentSize } from "convex/values";
import { describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";
import {
  DONE_IDS_MAX, HISTOGRAM_MIN_ANSWERS, HISTOGRAM_SHARDS, RECENT_MAX, SERIES_MAX_POINTS, type RatingSeries, type ScoredAnswer,
  appendRating, applyAnswers, emptyProgress, emptySeries, getProgress, moveInHistogram,
  normalizedBuckets, readHistogram, recordProgress, removeRollups, shardFor, slotFor,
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

const readHistogram_ = (t: ReturnType<typeof setup>) => t.run((ctx) => readHistogram(ctx));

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

  it("stops the done list at DONE_IDS_MAX with a warning instead of throwing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const full = applyAnswers(emptyProgress(), Array.from({ length: DONE_IDS_MAX }, (_, i) => answer(i)));
    expect(full.doneIds).toHaveLength(DONE_IDS_MAX);
    expect(warn).not.toHaveBeenCalled();

    const next = applyAnswers(full, [answer(DONE_IDS_MAX), answer(DONE_IDS_MAX + 1)]);
    expect(next.doneIds).toHaveLength(DONE_IDS_MAX);
    expect(next.doneIds.at(-1)).toBe(publicId(DONE_IDS_MAX - 1));
    // The answers still count everywhere else.
    expect(next.recent[0]!.questionId).toBe(publicId(DONE_IDS_MAX + 1));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("2 correct answer(s) not added");
    warn.mockRestore();
  });

  it("skips an answer whose eventId is already in recent (replay backstop)", () => {
    const once = applyAnswers(emptyProgress(), [answer(1, { eventId: "e1" }), answer(2, { eventId: "e2" })]);
    const replayed = applyAnswers(once, [answer(1, { eventId: "e1" }), answer(2, { eventId: "e2" }), answer(3, { eventId: "e3" })]);
    expect(replayed.recent.map((r) => r.eventId)).toEqual(["e3", "e2", "e1"]);
    expect(replayed.ratingSeries.points).toHaveLength(3);
    // Within one batch too.
    expect(applyAnswers(emptyProgress(), [answer(1, { eventId: "x" }), answer(1, { eventId: "x" })]).recent).toHaveLength(1);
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

  describe("recordProgress writes once and returns the row as stored (#239)", () => {
    /** The progress writes (an insert or a patch) and the shard reads a call makes. */
    async function traced<R>(t: ReturnType<typeof setup>, run: (ctx: MutationCtx) => Promise<R>) {
      return t.run(async (ctx) => {
        const trace = { progressWrites: 0, progressReads: 0, shardQueries: 0 };
        const db = new Proxy(ctx.db, {
          get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver) as (...a: unknown[]) => unknown;
            if (prop === "query") {
              return (table: string) => {
                if (table === "userProgress") trace.progressReads++;
                if (table === "ratingHistogram") trace.shardQueries++;
                return target.query(table as never);
              };
            }
            if (prop === "get") { trace.progressReads++; return value.bind(target); }
            if (prop === "patch" || prop === "insert") {
              return (...a: unknown[]) => {
                if (a[0] === "userProgress" || (typeof a[0] === "string" && target.normalizeId("userProgress", a[0]))) trace.progressWrites++;
                return value.apply(target, a);
              };
            }
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        const result = await run({ ...ctx, db } as typeof ctx);
        return { result, trace };
      });
    }

    it("returns exactly the stored row, for the insert, a patch, a move and a removal", async () => {
      const t = setup();
      const userId = await t.run((ctx) => ctx.db.insert("users", {}));
      const slot = { shard: shardFor(userId), bucket: 7 };
      const stored = () => t.run((ctx) => getProgress(ctx, userId));

      const first = await t.run((ctx) => recordProgress(ctx, userId, [answer(1)], 10));
      expect(first).toEqual(await stored());

      const entered = await t.run((ctx) => recordProgress(ctx, userId, [answer(2)], 20, slot));
      expect(entered).toEqual(await stored());
      expect(entered.histogramSlot).toEqual(slot);

      const held = await t.run((ctx) => recordProgress(ctx, userId, [answer(3)], 30, slot));
      expect(held).toEqual(await stored());
      expect(held.histogramSlot).toEqual(slot);

      const moved = await t.run((ctx) => recordProgress(ctx, userId, [answer(4)], 40, { shard: slot.shard, bucket: 8 }));
      expect(moved).toEqual(await stored());
      expect(moved.histogramSlot?.bucket).toBe(8);

      // No slot argument leaves the histogram and the recorded slot alone.
      const untouched = await t.run((ctx) => recordProgress(ctx, userId, [answer(5)], 50));
      expect(untouched).toEqual(await stored());
      expect(untouched.histogramSlot?.bucket).toBe(8);

      const left = await t.run((ctx) => recordProgress(ctx, userId, [answer(6)], 60, null));
      expect(left).toEqual(await stored());
      expect("histogramSlot" in left).toBe(false);
      expect((await readHistogram_(t)).total).toBe(0);
    });

    it("writes the row once and reads it once, with or without a bin move", async () => {
      const t = setup();
      const [a, b] = await t.run(async (ctx) => [await ctx.db.insert("users", {}), await ctx.db.insert("users", {})]);
      // First batch: the insert, entering the histogram. Its one extra read is the
      // new row's `_creationTime`, paid once in a player's life.
      const first = await traced(t, (ctx) => recordProgress(ctx, a, [answer(1)], 1, { shard: shardFor(a), bucket: 5 }));
      expect(first.trace).toMatchObject({ progressWrites: 1, progressReads: 2 });
      expect(first.trace.shardQueries).toBe(1);
      // A bin move: the slot rides in the same patch.
      const moved = await traced(t, (ctx) => recordProgress(ctx, a, [answer(2)], 2, { shard: shardFor(a), bucket: 6 }));
      expect(moved.trace).toMatchObject({ progressWrites: 1, progressReads: 1 });
      expect(moved.trace.shardQueries).toBe(2); // out of bin 5, into bin 6
      // The same bin: one write, no shard queried at all (#241).
      const held = await traced(t, (ctx) => recordProgress(ctx, a, [answer(3)], 3, { shard: shardFor(a), bucket: 6 }));
      expect(held.trace).toEqual({ progressWrites: 1, progressReads: 1, shardQueries: 0 });
      // Not eligible and not counted (also an insert): nothing to move.
      const quiet = await traced(t, (ctx) => recordProgress(ctx, b, [answer(1)], 1, null));
      expect(quiet.trace).toEqual({ progressWrites: 1, progressReads: 2, shardQueries: 0 });
    });

    it("keeps the counts and the recorded slots in step across moves", async () => {
      const t = setup();
      const userId = await t.run((ctx) => ctx.db.insert("users", {}));
      const total = () => readHistogram_(t);
      await t.run((ctx) => recordProgress(ctx, userId, [answer(1)], 1, { shard: shardFor(userId), bucket: 3 }));
      expect((await total()).buckets[3]).toBe(1);
      await t.run((ctx) => recordProgress(ctx, userId, [answer(2)], 2, { shard: shardFor(userId), bucket: 4 }));
      expect(await total()).toMatchObject({ total: 1 });
      expect((await total()).buckets[3]).toBe(0);
      expect((await total()).buckets[4]).toBe(1);
      await t.run((ctx) => recordProgress(ctx, userId, [answer(3)], 3, null));
      expect((await total()).total).toBe(0);
    });
  });

  /** A row built only through the writers: `n` correct answers with outbox ids, then a histogram slot. */
  async function grownRow(n: number) {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const row = await t.run(async (ctx) => {
      const BATCH = 1_000;
      for (let start = 0; start < n; start += BATCH) {
        const batch = Array.from({ length: Math.min(BATCH, n - start) }, (_, k) => {
          const i = start + k;
          // Full-precision ratings, millisecond times and UUID-length outbox ids: the widest entries get.
          return answer(i, {
            at: 1_765_000_000_000 + i, ratingAfter: 1_234.567_891_234 + i,
            eventId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          });
        });
        await recordProgress(ctx, userId, batch, 1_765_000_000_000 + start);
      }
      await moveInHistogram(ctx, (await getProgress(ctx, userId))!, { shard: 0, bucket: HISTOGRAM_BINS - 1 }, 1);
      return (await getProgress(ctx, userId))!;
    });
    warn.mockRestore();
    return row;
  }

  it("a maximal document (2,100 done, 200 points, 50 recent) is under 64 KB", async () => {
    const row = await grownRow(2_100);
    expect(row.doneIds).toHaveLength(2_100);
    expect(row.ratingSeries.points.length).toBeGreaterThan(SERIES_MAX_POINTS / 2);
    expect(row.ratingSeries.points.length).toBeLessThanOrEqual(SERIES_MAX_POINTS);
    expect(row.recent).toHaveLength(RECENT_MAX);
    const bytes = getDocumentSize(row);
    console.log(`userProgress with 2,100 done: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB) of 65,536`);
    expect(bytes).toBeLessThan(64 * 1024);
  });

  it("at the DONE_IDS_MAX ceiling the document is still under 64 KB", async () => {
    const row = await grownRow(DONE_IDS_MAX + 100);
    expect(row.doneIds).toHaveLength(DONE_IDS_MAX);
    const bytes = getDocumentSize(row);
    console.log(`userProgress at the ceiling (${DONE_IDS_MAX} done): ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB) of 65,536`);
    expect(bytes).toBeLessThan(64 * 1024);
  });
});

describe("ratingHistogram", () => {
  const eligible = (rating: number) => ({ rating, serverAnswered: HISTOGRAM_MIN_ANSWERS });

  it("counts only players past the minimum answers", () => {
    expect(slotFor("u", { rating: 1500, serverAnswered: HISTOGRAM_MIN_ANSWERS - 1 })).toBeNull();
    expect(slotFor("u", eligible(1500))).toEqual({ shard: shardFor("u"), bucket: bucketForRating(1500) });
    // A legacy row without the field is not eligible, whatever `answered` says.
    expect(slotFor("u", { rating: 1500 })).toBeNull();
    // Sharding is deterministic and in range.
    expect(shardFor("k57abc", 4)).toBe(shardFor("k57abc", 4));
    expect(shardFor("k57abc", 4)).toBeGreaterThanOrEqual(0);
    expect(shardFor("k57abc", 4)).toBeLessThan(4);
  });

  it("is created on the first entry, then moves a player between bins and out", async () => {
    const t = setup();
    const [a, b] = await t.run(async (ctx) => [await ctx.db.insert("users", {}), await ctx.db.insert("users", {})]);
    // A distinct `now` per call, so a shard write always shows in `updatedAt`.
    let clock = 0;
    const enter = (userId: Id<"users">, slot: ReturnType<typeof slotFor>) => t.run(async (ctx) => {
      const now = ++clock;
      const p = await recordProgress(ctx, userId, [], now);
      await moveInHistogram(ctx, p, slot, now);
      return readHistogram(ctx);
    });
    const shardWrittenAt = () => t.run(async (ctx) => (await ctx.db.query("ratingHistogram").first())?.updatedAt);

    // Not eligible yet: nothing is written.
    expect((await enter(a, slotFor(a, { rating: 1500, serverAnswered: 5 }))).total).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("ratingHistogram").collect())).toHaveLength(0);

    let h = await enter(a, slotFor(a, eligible(1500)));
    expect(h.total).toBe(1);
    expect(h.buckets[bucketForRating(1500)]).toBe(1);
    h = await enter(b, slotFor(b, eligible(1500)));
    expect(h.buckets[bucketForRating(1500)]).toBe(2);

    // A rating move inside a bin writes nothing; across bins it moves the count.
    const writtenAt = await shardWrittenAt();
    h = await enter(a, slotFor(a, eligible(1510)));
    expect(await shardWrittenAt()).toBe(writtenAt);
    h = await enter(a, slotFor(a, eligible(1900)));
    expect(await shardWrittenAt()).toBeGreaterThan(writtenAt!);
    expect(h.buckets[bucketForRating(1500)]).toBe(1);
    expect(h.buckets[bucketForRating(1900)]).toBe(1);
    expect(h.total).toBe(2);
    expect(await t.run((ctx) => getProgress(ctx, a))).toMatchObject({
      histogramSlot: { shard: shardFor(a), bucket: bucketForRating(1900) },
    });

    // Leaving: the slot is cleared and the count drops.
    h = await enter(a, null);
    expect(h.total).toBe(1);
    expect((await t.run((ctx) => getProgress(ctx, a)))!.histogramSlot).toBeUndefined();
    // One shard document per shard in use, however the two players fell.
    const docs = await t.run((ctx) => ctx.db.query("ratingHistogram").collect());
    expect(docs.length).toBeLessThanOrEqual(2);
    expect(docs.reduce((n, d) => n + d.total, 0)).toBe(1);
  });

  it("normalizes a shard's buckets to the current bin count", () => {
    expect(normalizedBuckets([])).toEqual(new Array(HISTOGRAM_BINS).fill(0));
    // Short (fewer bins than now): padded with zeros, counts kept in place.
    const short = normalizedBuckets([1, 2, 3]);
    expect(short).toHaveLength(HISTOGRAM_BINS);
    expect(short.slice(0, 4)).toEqual([1, 2, 3, 0]);
    // Long (more bins than now): the overflow folds into the last bin, so no player is lost.
    const long = normalizedBuckets(Array.from({ length: HISTOGRAM_BINS + 3 }, () => 1));
    expect(long).toHaveLength(HISTOGRAM_BINS);
    expect(long.at(-1)).toBe(4);
    expect(long.reduce((a, b) => a + b, 0)).toBe(HISTOGRAM_BINS + 3);
  });

  it("warns instead of going below zero when a decrement finds nothing", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await t.run(async (ctx) => {
      const p = await recordProgress(ctx, userId, [], 1);
      // A slot written around moveInHistogram: the counts never saw it.
      await ctx.db.patch(p._id, { histogramSlot: { shard: 0, bucket: 4 } });
      await moveInHistogram(ctx, (await getProgress(ctx, userId))!, null, 2);
    });
    expect(String(warn.mock.calls[0]?.[0])).toContain("drift");
    expect((await t.run((ctx) => readHistogram(ctx))).total).toBe(0);
    warn.mockRestore();
  });

  it("spreads players over every shard, and one player always on the same", () => {
    const ids = Array.from({ length: 2_000 }, (_, i) => `k57${i.toString(36)}ab${(i * 7919).toString(36)}`);
    const counts = new Array<number>(HISTOGRAM_SHARDS).fill(0);
    for (const id of ids) counts[shardFor(id)]!++;
    expect(HISTOGRAM_SHARDS).toBeGreaterThan(1);
    // Even enough that no shard carries more than twice its fair share (#241).
    expect(Math.min(...counts)).toBeGreaterThan(0);
    expect(Math.max(...counts)).toBeLessThan((2 * ids.length) / HISTOGRAM_SHARDS);
  });

  it("a player recorded on another shard decrements that shard, and the read sums all", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    const h = await t.run(async (ctx) => {
      const p = await recordProgress(ctx, userId, [], 1);
      await moveInHistogram(ctx, p, { shard: 3, bucket: 5 }, 1);
      // A bin change: leaves shard 3, enters the shard they belong on now.
      await moveInHistogram(ctx, (await getProgress(ctx, userId))!, { shard: 0, bucket: 6 }, 2);
      return {
        all: await readHistogram(ctx),
        shards: (await ctx.db.query("ratingHistogram").collect()).map((d) => [d.shard, d.total]),
      };
    });
    expect(h.all.total).toBe(1);
    expect(h.all.buckets[5]).toBe(0);
    expect(h.all.buckets[6]).toBe(1);
    expect(h.shards.sort()).toEqual([[0, 1], [3, 0]]);
  });

  it("while the bin holds, a player on an old shard is left alone: no shard is read or written", async () => {
    const t = setup();
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    // Counted on shard 0 (as every player was while there was one shard), now belonging elsewhere.
    const elsewhere = shardFor(userId) === 0 ? 1 : shardFor(userId);
    await t.run(async (ctx) => {
      const p = await recordProgress(ctx, userId, [], 1);
      await moveInHistogram(ctx, p, { shard: 0, bucket: 5 }, 1);
    });
    const shardsRead = await t.run(async (ctx) => {
      // Count the queries a move makes against the histogram table: a read alone
      // puts the document in the transaction's read set, so a concurrent writer conflicts.
      let queried = 0;
      const db = new Proxy(ctx.db, {
        get(target, prop, receiver) {
          if (prop === "query") return (table: string) => { if (table === "ratingHistogram") queried++; return target.query(table as never); };
          return Reflect.get(target, prop, receiver);
        },
      });
      const p = (await getProgress(ctx, userId))!;
      await moveInHistogram({ ...ctx, db } as typeof ctx, p, { shard: elsewhere, bucket: 5 }, 2);
      return queried;
    });
    expect(shardsRead).toBe(0);
    expect(await t.run((ctx) => getProgress(ctx, userId))).toMatchObject({ histogramSlot: { shard: 0, bucket: 5 } });
    expect(await t.run(async (ctx) => (await ctx.db.query("ratingHistogram").collect()).map((d) => [d.shard, d.updatedAt]))).toEqual([[0, 1]]);
  });

  it("a move between two shards leaves counts additive: the sum over shards follows the bins", async () => {
    const t = setup();
    const users = await t.run(async (ctx) => Promise.all(Array.from({ length: 40 }, () => ctx.db.insert("users", {}))));
    const total = await t.run(async (ctx) => {
      for (const [i, u] of users.entries()) {
        const p = await recordProgress(ctx, u, [], 1);
        await moveInHistogram(ctx, p, slotFor(u, eligible(700 + i * 30)), 1);
      }
      // Everyone climbs two bins, then half leave.
      for (const [i, u] of users.entries()) {
        const p = (await getProgress(ctx, u))!;
        await moveInHistogram(ctx, p, slotFor(u, eligible(700 + i * 30 + 160)), 2);
      }
      for (const u of users.slice(0, 20)) await moveInHistogram(ctx, (await getProgress(ctx, u))!, null, 3);
      const docs = await ctx.db.query("ratingHistogram").collect();
      return { read: await readHistogram(ctx), sums: docs.reduce((n, d) => n + d.total, 0), docs: docs.length };
    });
    expect(total.read.total).toBe(20);
    expect(total.sums).toBe(20);
    expect(total.read.buckets.reduce((a, b) => a + b, 0)).toBe(20);
    expect(total.docs).toBeGreaterThan(1);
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
