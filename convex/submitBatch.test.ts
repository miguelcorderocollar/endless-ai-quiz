/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";
import { ANSWER_BUCKET_CAPACITY, rateLimiter } from "./rateLimits";
import { RESET_BATCH } from "./lib/history";
import { HISTOGRAM_MIN_ANSWERS, getProgress, readHistogram, shardFor } from "./lib/rollups";
import { getKeyRow, upsertKey } from "./lib/questionKeys";
import { submitAnswers, type SubmitItem } from "./lib/submit";
import { SUBMIT_BATCH_MAX } from "../src/lib/answers/outboxCore";
import { STARTING_ELO, authoredQuestionRating, scoreAnswer, scoreQuestion } from "../src/lib/quiz/elo";
import { bucketForRating } from "../src/lib/quiz/histogram";

/**
 * `answers:submitBatch` (#109): the server re-grades every pick, scores Elo
 * sequentially and writes the rollups once per batch, and `answers:answer` is
 * the same code as a one-item batch. These specs run the real mutations
 * against the in-memory backend. convex-test enforces no transaction limit, so
 * the bound is measured instead: `counted` wraps the db and counts documents
 * read and written, per table.
 */

const modules = import.meta.glob("./**/*.*s");
afterEach(() => vi.useRealTimers());

const QUESTIONS = 40;
const publicId = (i: number) => `con-${String(i).padStart(4, "0")}`;
/** Question i's answer is "yes", its difficulty cycles 1 to 4. */
const FRESH = "2026-01-01";

/**
 * `keys: false` is a deployment where no publish has filled `questionKeys` yet:
 * grading falls back to the `questions` rows (#239). The default is the state
 * `questions:sync` leaves, one key row per question.
 */
async function setup({ keys = true }: { keys?: boolean } = {}) {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const questionIds = await t.run(async (ctx) => {
    const ids: Id<"questions">[] = [];
    for (let i = 1; i <= QUESTIONS; i++) {
      ids.push(await ctx.db.insert("questions", {
        questionId: publicId(i), text: `Question ${i}?`, options: ["yes", "no"], answer: "yes",
        category: i % 2 ? "concepts" : "history", difficulty: 1 + (i % 4), explanation: "Fixture",
        source: { kind: "none" }, tags: [], addedAt: FRESH, status: "published", updatedAt: 1,
      }));
      if (keys) await upsertKey(ctx, (await ctx.db.get(ids.at(-1)!))!);
    }
    return ids;
  });
  const newUser = async () => {
    const userId = await t.run((ctx) => ctx.db.insert("users", {}));
    return { userId, authed: t.withIdentity({ subject: userId }) };
  };
  return { t, questionIds, newUser, ...(await newUser()) };
}

/** What `questions:prune` does to one question: the row and its grading key (#239). */
async function archive(ctx: MutationCtx, questionId: string) {
  const q = await ctx.db.query("questions").withIndex("by_questionId", (x) => x.eq("questionId", questionId)).unique();
  await ctx.db.patch(q!._id, { status: "archived" });
  const key = await getKeyRow(ctx, questionId);
  if (key) await ctx.db.patch(key._id, { status: "archived" });
}

/** Item `i` (1-based question), right unless `i` is a multiple of 3. */
const item = (i: number, eventId = `e-${i}`, over: Partial<SubmitItem> = {}) => ({
  eventId, questionId: publicId(i), picked: i % 3 === 0 ? "no" : "yes", answeredAt: Date.now(), ...over,
});
const items = (from: number, n: number) => Array.from({ length: n }, (_, k) => item(from + k));

type Test = Awaited<ReturnType<typeof setup>>["t"];
const eventsOf = (t: Test, userId: Id<"users">) =>
  t.run((ctx) => ctx.db.query("answerEvents").withIndex("by_user", (q) => q.eq("userId", userId)).collect());
const statsOf = (t: Test, userId: Id<"users">) =>
  t.run((ctx) => ctx.db.query("userStats").withIndex("by_user", (q) => q.eq("userId", userId)).unique());
const progressOf = (t: Test, userId: Id<"users">) => t.run((ctx) => getProgress(ctx, userId));
const histogram = (t: Test) => t.run((ctx) => readHistogram(ctx));

/** Gives a player a rollup that says they have answered `serverAnswered` questions, as a placed player has. */
async function place(t: Test, userId: Id<"users">, serverAnswered = HISTOGRAM_MIN_ANSWERS) {
  await t.run(async (ctx) => {
    const row = await ctx.db.query("userStats").withIndex("by_user", (q) => q.eq("userId", userId)).unique();
    const fields = { rating: STARTING_ELO, answered: serverAnswered, serverAnswered };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("userStats", { userId, ...fields, correct: 0, streak: 0, bestStreak: 0, byCategory: [], updatedAt: 1 });
  });
}

/** Spends the answer quota from the limiter, leaving `left` tokens (see hardening.test.ts). */
async function spendAnswerQuota(t: Test, userId: Id<"users">, left: number, alreadySpent = 0) {
  const status = await t.run((ctx) => rateLimiter.limit(ctx, "answer", {
    key: userId, count: ANSWER_BUCKET_CAPACITY - left - alreadySpent,
  }));
  expect(status.ok).toBe(true);
}

/** Inserts `count` past events for a user, a minute apart, as a long-time player has. */
async function insertHistory(t: Test, userId: Id<"users">, questionId: Id<"questions">, count: number) {
  await t.run(async (ctx) => {
    const start = Date.now() - count * 60_000;
    let rating = STARTING_ELO;
    for (let i = 0; i < count; i++) {
      const correct = i % 3 !== 0;
      const after = rating + (correct ? 2 : -3);
      await ctx.db.insert("answerEvents", {
        userId, questionId, category: "concepts", difficulty: 1, correct,
        ratingBefore: rating, ratingAfter: after, createdAt: start + i * 60_000,
      });
      rating = after;
    }
  });
}

type Counts = {
  reads: number; queries: number; writes: number; componentCalls: number;
  readsByTable: Record<string, number>;
  /** Writes to `questionStats` (an insert or a patch), the table #33 adds. */
  questionStatsWrites: number;
  /** Writes to `userProgress`, the row a batch must write once (#239). */
  progressWrites: number;
};

/**
 * A ctx whose `db` counts the documents it reads and writes. A read counts the
 * documents a `get` or a terminal `take`, `first`, `unique` or `collect`
 * returns, which for an index range is what Convex bills. Rate-limiter calls go
 * through `runMutation` into the component's own tables, counted apart.
 */
function counted(ctx: MutationCtx): { ctx: MutationCtx; counts: Counts } {
  const counts: Counts = { reads: 0, queries: 0, writes: 0, componentCalls: 0, readsByTable: {}, questionStatsWrites: 0, progressWrites: 0 };
  const read = (table: string, n: number) => {
    counts.reads += n;
    counts.readsByTable[table] = (counts.readsByTable[table] ?? 0) + n;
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
      if (prop === "query") {
        return (table: string) => { counts.queries++; return wrapQuery(table, target.query(table as never)); };
      }
      if (prop === "get") {
        return async (...a: unknown[]) => {
          const r = await value.apply(target, a);
          read("get", r ? 1 : 0);
          return r;
        };
      }
      if (["insert", "patch", "replace", "delete"].includes(String(prop))) {
        return (...a: unknown[]) => {
          counts.writes++;
          const first = String(a[0]);
          if (first === "questionStats" || target.normalizeId("questionStats", first)) counts.questionStatsWrites++;
          if (first === "userProgress" || target.normalizeId("userProgress", first)) counts.progressWrites++;
          return value.apply(target, a);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const wrapped = new Proxy(ctx, {
    get(target, prop) {
      if (prop === "db") return db;
      const value = Reflect.get(target, prop) as unknown;
      if (prop === "runMutation") {
        return (...a: unknown[]) => {
          counts.componentCalls++;
          return (value as (...x: unknown[]) => unknown).apply(target, a);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ctx: wrapped, counts };
}

/** One `submitAnswers` call under the counting ctx, as `answers:submitBatch` makes it. */
async function measure(t: Test, userId: Id<"users">, batch: SubmitItem[]) {
  return await t.run(async (ctx) => {
    const user = (await ctx.db.get(userId)) as Doc<"users">;
    const c = counted(ctx);
    const outcome = await submitAnswers(c.ctx, user, batch);
    return { outcome, counts: c.counts };
  });
}

describe("answers.submitBatch", () => {
  it("records a batch in order and returns each result, the rating and the count", async () => {
    const { t, authed, userId } = await setup();
    const batch = items(1, 10);
    const out = await authed.mutation(api.answers.submitBatch, { items: batch });
    expect(out.results).toHaveLength(10);
    expect(out.results.map((r) => r.eventId)).toEqual(batch.map((b) => b.eventId));
    expect(out.results.every((r) => r.status === "recorded")).toBe(true);
    // Each answer starts from the one before it, from STARTING_ELO.
    let rating = STARTING_ELO;
    out.results.forEach((r, k) => {
      if (r.status !== "recorded") throw new Error("expected recorded");
      const q = batch[k]!;
      const correct = q.picked === "yes";
      const expected = scoreAnswer(rating, 1 + ((k + 1) % 4), correct, k).rating;
      expect(r).toMatchObject({ correct, ratingBefore: rating });
      expect(r.ratingAfter).toBeCloseTo(expected, 9);
      rating = r.ratingAfter;
    });
    expect(out).toMatchObject({ rating, serverAnswered: 10 });
    expect(await statsOf(t, userId)).toMatchObject({ rating, answered: 10, serverAnswered: 10, correct: 7 });
    expect(await eventsOf(t, userId)).toHaveLength(10);
  });

  it("re-grades from the stored answer: a client verdict is not an input", async () => {
    const { authed } = await setup();
    const out = await authed.mutation(api.answers.submitBatch, {
      items: [item(1, "g1", { picked: "no" }), item(2, "g2", { picked: "yes" })],
    });
    expect(out.results.map((r) => r.status === "recorded" && r.correct)).toEqual([false, true]);
  });

  it("is idempotent: an exact replay returns the stored results and writes nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId } = await setup();
    const first = await authed.mutation(api.answers.submitBatch, { items: items(1, 10) });
    const snapshot = async () => ({
      events: await eventsOf(t, userId), stats: await statsOf(t, userId),
      progress: await progressOf(t, userId), histogram: await histogram(t),
    });
    const before = await snapshot();
    vi.advanceTimersByTime(60_000);
    const replay = await authed.mutation(api.answers.submitBatch, { items: items(1, 10) });
    expect(replay.results.every((r) => r.status === "deduped")).toBe(true);
    expect(replay.results.map((r) => ({ ...r, status: "" }))).toEqual(first.results.map((r) => ({ ...r, status: "" })));
    expect(replay).toMatchObject({ rating: first.rating, serverAnswered: 10 });
    // Same rows, byte for byte, `updatedAt` included.
    expect(await snapshot()).toEqual(before);
  });

  it("completes a partly replayed batch: only the new items are scored", async () => {
    const { t, authed, userId } = await setup();
    await authed.mutation(api.answers.submitBatch, { items: items(1, 4) });
    const out = await authed.mutation(api.answers.submitBatch, { items: items(1, 8) });
    expect(out.results.map((r) => r.status)).toEqual([...Array(4).fill("deduped"), ...Array(4).fill("recorded")]);
    expect(await eventsOf(t, userId)).toHaveLength(8);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 8, serverAnswered: 8 });
    expect((await progressOf(t, userId))!.recent.map((r) => r.eventId)).toEqual(
      ["e-8", "e-7", "e-6", "e-5", "e-4", "e-3", "e-2", "e-1"],
    );
  });

  it("records only the valid items of a mixed batch, and never fails it (#57)", async () => {
    const { t, authed, userId } = await setup();
    await t.run((ctx) => archive(ctx, publicId(5)));
    const out = await authed.mutation(api.answers.submitBatch, {
      items: [
        item(1),
        { ...item(2), questionId: "con-9999" },
        item(3),
        item(5), // archived
        { ...item(4), eventId: "" },
        { ...item(6), eventId: "x".repeat(101) },
        item(7),
      ],
    });
    expect(out.results.map((r) => r.status)).toEqual([
      "recorded", "rejected", "recorded", "rejected", "rejected", "rejected", "recorded",
    ]);
    expect(out.results.filter((r) => r.status === "rejected").map((r) => r.status === "rejected" && r.reason)).toEqual([
      "unknown_question", "unknown_question", "invalid_event_id", "invalid_event_id",
    ]);
    expect(await eventsOf(t, userId)).toHaveLength(3);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 3, serverAnswered: 3 });
    // Elo chains over the valid ones only.
    const recorded = out.results.filter((r) => r.status === "recorded");
    expect(recorded[1]).toMatchObject({ ratingBefore: (recorded[0] as { ratingAfter: number }).ratingAfter });
    expect(out.rating).toBe((recorded[2] as { ratingAfter: number }).ratingAfter);
  });

  it("rejects a batch over the cap", async () => {
    const { t, authed, userId } = await setup();
    expect(SUBMIT_BATCH_MAX).toBe(25);
    expect((await authed.mutation(api.answers.submitBatch, { items: items(1, 25) })).results).toHaveLength(25);
    await expect(authed.mutation(api.answers.submitBatch, { items: items(1, 26) })).rejects.toThrow(/at most 25/);
    // Refused whole: nothing past the first batch was written.
    expect(await eventsOf(t, userId)).toHaveLength(25);
  });

  it("accepts an empty batch and reports the current rating", async () => {
    const { authed } = await setup();
    expect(await authed.mutation(api.answers.submitBatch, { items: [] }))
      .toEqual({ results: [], rating: STARTING_ELO, serverAnswered: 0 });
    await authed.mutation(api.answers.submitBatch, { items: items(1, 3) });
    const out = await authed.mutation(api.answers.submitBatch, { items: [] });
    expect(out.serverAnswered).toBe(3);
    expect(out.rating).toBe((await authed.query(api.answers.myStats))!.rating);
  });

  it("needs a signed-in account", async () => {
    const { t } = await setup();
    await expect(t.mutation(api.answers.submitBatch, { items: items(1, 1) })).rejects.toThrow("Sign in required.");
  });

  it("records an event id repeated inside one batch once", async () => {
    const { t, authed, userId } = await setup();
    const out = await authed.mutation(api.answers.submitBatch, {
      items: [item(1, "same"), item(2, "other"), item(1, "same")],
    });
    expect(out.results.map((r) => r.status)).toEqual(["recorded", "recorded", "deduped"]);
    expect(out.results[2]).toMatchObject({ ratingAfter: (out.results[0] as { ratingAfter: number }).ratingAfter });
    expect(await eventsOf(t, userId)).toHaveLength(2);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 2 });
    // The twin never reaches the rollups: two answers, not three.
    const progress = (await progressOf(t, userId))!;
    expect(progress.recent.map((r) => r.eventId)).toEqual(["other", "same"]);
    expect(progress.ratingSeries.points).toHaveLength(2);
    expect(progress.ratingSeries.points.map((p) => p.rating)).toEqual(
      (await eventsOf(t, userId)).map((e) => e.ratingAfter),
    );
  });

  it("dedupes a replay whose question has been archived since, but not a new answer to it", async () => {
    const { t, authed, userId } = await setup();
    const batch = [item(1, "a"), item(2, "b")];
    await authed.mutation(api.answers.submitBatch, { items: batch });
    await t.run(async (ctx) => {
      for (const id of [publicId(1), publicId(2)]) await archive(ctx, id);
    });
    const out = await authed.mutation(api.answers.submitBatch, { items: [...batch, item(1, "new")] });
    expect(out.results.map((r) => r.status)).toEqual(["deduped", "deduped", "rejected"]);
    expect(await eventsOf(t, userId)).toHaveLength(2);
    // answers:answer keeps its order: an archived question throws before the replay lookup.
    await expect(authed.mutation(api.answers.answer, { questionId: publicId(1), picked: "yes", eventId: "a" }))
      .rejects.toThrow("Unknown question.");
  });

  it("dates the rollup entries with the client clock, clamped to the server's", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const { t, authed, userId } = await setup();
    await authed.mutation(api.answers.submitBatch, {
      items: [
        item(1, "past", { answeredAt: 1_799_999_000_000 }),
        item(2, "future", { answeredAt: 1_900_000_000_000 }),
        item(4, "nan", { answeredAt: NaN }),
        item(5, "negative", { answeredAt: -5 }),
      ],
    });
    const ats = Object.fromEntries((await progressOf(t, userId))!.recent.map((r) => [r.eventId, r.at]));
    // The event log keeps the server's time; the rollups clamp the client's to it.
    const [{ createdAt: serverNow }] = await eventsOf(t, userId) as [Doc<"answerEvents">];
    expect(serverNow).toBeGreaterThanOrEqual(1_800_000_000_000);
    expect((await eventsOf(t, userId)).every((e) => e.createdAt === serverNow)).toBe(true);
    expect(ats).toEqual({ past: 1_799_999_000_000, future: serverNow, nan: serverNow, negative: 0 });
  });
});

describe("one by one", () => {
  it("scores a batch exactly as the same answers one at a time, rollups included", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, newUser, authed: batched, userId: batchedId } = await setup();
    const single = await newUser();
    const batch = items(1, 25);

    const batchOut = await batched.mutation(api.answers.submitBatch, { items: batch });
    const oneByOne: Awaited<ReturnType<typeof single.authed.mutation<typeof api.answers.answer>>>[] = [];
    for (const b of batch) {
      oneByOne.push(await single.authed.mutation(api.answers.answer, {
        questionId: b.questionId, picked: b.picked, eventId: b.eventId,
      }));
    }

    batchOut.results.forEach((r, k) => {
      if (r.status !== "recorded") throw new Error("expected recorded");
      expect(r).toMatchObject({
        correct: oneByOne[k]!.correct, ratingBefore: oneByOne[k]!.ratingBefore,
        ratingAfter: oneByOne[k]!.ratingAfter, delta: oneByOne[k]!.delta,
      });
    });
    expect(batchOut).toMatchObject({ rating: oneByOne[24]!.ratingAfter, serverAnswered: 25 });

    const strip = <T extends object>(row: T | null) => {
      const { _id, _creationTime, userId, updatedAt, ...rest } = (row ?? {}) as Record<string, unknown>;
      void _id; void _creationTime; void userId; void updatedAt;
      return rest;
    };
    expect(strip(await statsOf(t, batchedId))).toEqual(strip(await statsOf(t, single.userId)));
    // The clocks differ (the batch carries the client's, `answer` the server's), so `at` is left out.
    const noClock = async (id: Id<"users">) => {
      const p = strip(await progressOf(t, id)) as { recent: object[]; ratingSeries: { points: object[] } };
      // The shard follows the user id (#241), so two users differ in it by design; the bin is compared.
      return JSON.parse(JSON.stringify(p, (k, v) => (k === "at" || k === "shard" ? undefined : v)));
    };
    expect(await noClock(batchedId)).toEqual(await noClock(single.userId));
    const events = async (id: Id<"users">) => (await eventsOf(t, id)).map(strip);
    expect(await events(batchedId)).toEqual(await events(single.userId));

    // Both are eligible (25 answers) and in the same bin: the histogram counts each once.
    const rating = batchOut.rating;
    const h = await histogram(t);
    expect(h.total).toBe(2);
    expect(h.buckets[bucketForRating(rating)]).toBe(2);
  });
});

describe("a long history", () => {
  it("submits for a user with more than 600 events, reading no history", async () => {
    const { t, authed, userId, questionIds } = await setup();
    await insertHistory(t, userId, questionIds[0]!, 700);
    await authed.mutation(api.answers.ensureStats, {});
    const stats = await statsOf(t, userId);
    expect(stats).toMatchObject({ answered: 700, serverAnswered: 700 });
    const out = await authed.mutation(api.answers.submitBatch, { items: items(1, 10) });
    expect(out.results.every((r) => r.status === "recorded")).toBe(true);
    expect(out.results[0]).toMatchObject({ ratingBefore: stats!.rating });
    expect(out.serverAnswered).toBe(710);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 710, serverAnswered: 710, rating: out.rating });
    expect(await eventsOf(t, userId)).toHaveLength(710);
  });

  it("folds a user with events but no rollup once, and scores them as settled (#120)", async () => {
    const { t, authed, userId, questionIds } = await setup();
    await insertHistory(t, userId, questionIds[0]!, 700);
    const last = (await eventsOf(t, userId)).at(-1)!;
    const out = await authed.mutation(api.answers.submitBatch, { items: items(1, 3) });
    expect(out.results[0]).toMatchObject({ ratingBefore: last.ratingAfter });
    expect(out.serverAnswered).toBe(703);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 703, serverAnswered: 703, rating: out.rating });
  });

  it("answers a replay or an empty batch without folding the history of a user with no rollup", async () => {
    const { t, authed, userId, questionIds } = await setup();
    await insertHistory(t, userId, questionIds[0]!, 700);
    // Three of the events carry outbox ids, as a replayed batch would.
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("answerEvents").withIndex("by_user", (q) => q.eq("userId", userId)).take(3);
      for (const [k, r] of rows.entries()) await ctx.db.patch(r._id, { eventId: `old-${k}` });
    });
    const newest = (await eventsOf(t, userId)).at(-1)!;
    const replay = [item(1, "old-0"), item(2, "old-1"), item(3, "old-2")];
    const m = await measure(t, userId, replay);
    expect(m.outcome.results.map((r) => r.status)).toEqual(["deduped", "deduped", "deduped"]);
    // Three replay lookups and the newest event for the rating: not the 700-event fold.
    expect(m.counts.readsByTable["answerEvents"]).toBe(4);
    expect(m.counts.writes).toBe(0);
    expect(m.counts.componentCalls).toBe(0);
    expect(m.outcome.rating).toBe(newest.ratingAfter);
    // The count needs the fold, which is left for the next recorded batch.
    expect(m.outcome.serverAnswered).toBeUndefined();
    const empty = await measure(t, userId, []);
    expect(empty.counts.readsByTable["answerEvents"]).toBe(1);
    // Through the mutation: the rating comes back, the count is absent, nothing is created.
    const out = await authed.mutation(api.answers.submitBatch, { items: replay });
    expect(out).toMatchObject({ rating: newest.ratingAfter });
    expect("serverAnswered" in out).toBe(false);
    expect(await statsOf(t, userId)).toBeNull();
    // The next recorded batch folds once and reports the count.
    const next = await authed.mutation(api.answers.submitBatch, { items: [item(4)] });
    expect(next.serverAnswered).toBe(701);
  });

  it("answers a replay or an empty batch from userStats alone when it exists", async () => {
    const { t, authed, userId } = await setup();
    await authed.mutation(api.answers.submitBatch, { items: items(1, 3) });
    const m = await measure(t, userId, items(1, 3));
    expect(m.outcome).toMatchObject({ serverAnswered: 3 });
    expect(m.counts.writes).toBe(0);
    const stats = (await statsOf(t, userId))!;
    expect(m.outcome.rating).toBe(stats.rating);
  });

  it("reads and writes a bounded number of documents, whatever the history", async () => {
    const { t, newUser, userId, questionIds } = await setup();
    // A fresh account and a 700-event one, both with their rollups, then one more batch each.
    const long = await newUser();
    await insertHistory(t, long.userId, questionIds[0]!, 700);
    await long.authed.mutation(api.answers.ensureStats, {});
    await place(t, userId, 700);
    for (const id of [userId, long.userId]) await measure(t, id, items(21, 3));
    // Someone else (placed) has answered the measured questions, so both runs patch existing questionStats rows.
    const third = await newUser();
    await place(t, third.userId);
    await measure(t, third.userId, items(1, 10));

    const small = await measure(t, userId, items(1, 10));
    const big = await measure(t, long.userId, items(1, 10));
    for (const m of [small, big]) {
      expect(m.outcome.results.every((r) => r.status === "recorded")).toBe(true);
      // Per item: its grading key (#239; the replay lookup is a miss and reads
      // nothing), and per touched question its questionStats row (#33). Then
      // userStats, userProgress (read once, not read back) and at most the two
      // histogram shard docs.
      expect(m.counts.reads).toBeLessThanOrEqual(10 + 10 + 1 + 1 + 2);
      // Index lookups issued: a key and a replay per item, a questionStats
      // row per touched question, then the rollups.
      expect(m.counts.queries).toBeLessThanOrEqual(10 + 10 + 10 + 1 + 1 + 2);
      // Per item: one event, and per touched question one questionStats write.
      // Then userStats, userProgress once (the histogram slot rides in its
      // patch) and, when the bin changes, the two shard patches.
      expect(m.counts.writes).toBeLessThanOrEqual(10 + 10 + 1 + 1 + 2);
      expect(m.counts.progressWrites).toBe(1);
      expect(m.counts.readsByTable["questions"] ?? 0).toBe(0);
      expect(m.counts.questionStatsWrites).toBe(10);
      // Not one event was read: the history is never on the path.
      expect(m.counts.readsByTable["answerEvents"] ?? 0).toBe(0);
      // The rate limit is one call for the whole batch.
      expect(m.counts.componentCalls).toBe(1);
    }
    // The same cost for a long history as for a short one.
    // Placed players enter the histogram, whose bin move is the one cost that can differ
    // with the rating (not the history), so it is set aside.
    const { ratingHistogram: bigHist = 0, ...bigReads } = big.counts.readsByTable;
    const { ratingHistogram: smallHist = 0, ...smallReads } = small.counts.readsByTable;
    expect(bigReads).toEqual(smallReads);
    expect(big.counts.reads - bigHist).toBe(small.counts.reads - smallHist);
    expect(big.counts.questionStatsWrites).toBe(small.counts.questionStatsWrites);
    expect(big.counts.componentCalls).toBe(small.counts.componentCalls);
  });
});

describe("grading reads the slim key row (#239)", () => {
  /** What a batch records, with the ids that vary per account stripped. */
  const shape = (out: Awaited<ReturnType<typeof measure>>["outcome"]) => JSON.stringify(out);

  it("reads one key row per distinct question and no questions row", async () => {
    const { t, userId } = await setup();
    const batch = [...items(1, 6), item(1, "again-1"), item(2, "again-2")];
    const m = await measure(t, userId, batch);
    expect(m.outcome.results.every((r) => r.status === "recorded")).toBe(true);
    expect(m.counts.readsByTable["questionKeys"]).toBe(6);
    expect(m.counts.readsByTable["questions"] ?? 0).toBe(0);
  });

  it("falls back to the questions row while an id has no key, and records the same answers", async () => {
    const keyed = await setup();
    const bare = await setup({ keys: false });
    const batch = items(1, 10);
    const a = await measure(keyed.t, keyed.userId, batch);
    const b = await measure(bare.t, bare.userId, batch);
    expect(b.counts.readsByTable["questionKeys"] ?? 0).toBe(0);
    expect(b.counts.readsByTable["questions"]).toBe(10);
    expect(shape(b.outcome)).toBe(shape(a.outcome));
    // The same event shape either way, pointing at the questions row.
    const view = (e: Doc<"answerEvents">, ids: Id<"questions">[]) => ({
      q: ids.indexOf(e.questionId), correct: e.correct, ratingBefore: e.ratingBefore, ratingAfter: e.ratingAfter,
      category: e.category, difficulty: e.difficulty, eventId: e.eventId,
    });
    const [ea, eb] = [await eventsOf(keyed.t, keyed.userId), await eventsOf(bare.t, bare.userId)];
    expect(eb.map((e) => view(e, bare.questionIds))).toEqual(ea.map((e) => view(e, keyed.questionIds)));
    expect(ea.every((e) => e.questionId !== undefined && keyed.questionIds.includes(e.questionId))).toBe(true);
    expect(eb.every((e) => bare.questionIds.includes(e.questionId))).toBe(true);
  });

  it("mixes: an id with a key is read from it, one without from its question", async () => {
    const { t, authed, userId } = await setup();
    await t.run(async (ctx) => {
      const key = await getKeyRow(ctx, publicId(2));
      await ctx.db.delete(key!._id);
    });
    const m = await measure(t, userId, items(1, 3));
    expect(m.outcome.results.map((r) => r.status)).toEqual(["recorded", "recorded", "recorded"]);
    expect(m.counts.readsByTable["questionKeys"]).toBe(2);
    expect(m.counts.readsByTable["questions"]).toBe(1);
    // Questions 1 and 3 are graded by their key, question 2 by its row: all still the "yes" answer.
    expect((await eventsOf(t, userId)).map((e) => e.correct)).toEqual([true, true, false]);
    void authed;
  });

  it("an archived key rejects the item without reading the question", async () => {
    const { t, userId } = await setup();
    await t.run((ctx) => archive(ctx, publicId(1)));
    const m = await measure(t, userId, [item(1), item(2)]);
    expect(m.outcome.results.map((r) => r.status)).toEqual(["rejected", "recorded"]);
    expect(m.counts.readsByTable["questions"] ?? 0).toBe(0);
  });

  it("a question with no key that is archived is rejected too, and an unknown id", async () => {
    const { t, userId } = await setup({ keys: false });
    await t.run(async (ctx) => {
      const q = await ctx.db.query("questions").withIndex("by_questionId", (x) => x.eq("questionId", publicId(1))).unique();
      await ctx.db.patch(q!._id, { status: "archived" });
    });
    const m = await measure(t, userId, [item(1), item(2), { ...item(3), questionId: "con-9999" }]);
    expect(m.outcome.results.map((r) => r.status)).toEqual(["rejected", "recorded", "rejected"]);
  });

  it("grades by the key's answer: the key is what a publish keeps in step", async () => {
    const { t, userId } = await setup();
    // A key for a question whose answer changed ("no" now), as `sync` leaves it.
    await t.run(async (ctx) => {
      const q = await ctx.db.query("questions").withIndex("by_questionId", (x) => x.eq("questionId", publicId(1))).unique();
      await ctx.db.patch(q!._id, { answer: "no" });
      await upsertKey(ctx, (await ctx.db.get(q!._id))!);
    });
    const m = await measure(t, userId, [item(1)]);
    expect(m.outcome.results[0]).toMatchObject({ status: "recorded", correct: false });
  });
});

describe("a batch writes userProgress once, with the slot in the same patch (#239)", () => {
  it("through submitAnswers, with and without a bin move", async () => {
    const { t, userId } = await setup();
    // 19 answers placed: the batch crosses the bar and enters the histogram.
    await place(t, userId, HISTOGRAM_MIN_ANSWERS - 1);
    const entering = await measure(t, userId, items(1, 10));
    expect(entering.counts.progressWrites).toBe(1);
    const entered = (await progressOf(t, userId))!;
    expect(entered.histogramSlot).toEqual({ shard: shardFor(userId), bucket: bucketForRating(entering.outcome.rating) });
    expect((await histogram(t)).total).toBe(1);

    // Another batch: one write whether or not the bin changed, and the slot follows the rating.
    const next = await measure(t, userId, items(11, 10));
    expect(next.counts.progressWrites).toBe(1);
    const moved = (await progressOf(t, userId))!;
    expect(moved.histogramSlot).toEqual({ shard: shardFor(userId), bucket: bucketForRating(next.outcome.rating) });
    expect((await histogram(t)).total).toBe(1);
    expect(moved.recent).toHaveLength(20);
  });
});

describe("rate limit, per item", () => {
  it("records the prefix the quota allows and limits the rest, replays free", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId } = await setup();
    await spendAnswerQuota(t, userId, 3);
    const batch = items(1, 5);
    const out = await authed.mutation(api.answers.submitBatch, { items: batch });
    expect(out.results.map((r) => r.status)).toEqual(["recorded", "recorded", "recorded", "rate_limited", "rate_limited"]);
    for (const r of out.results.slice(3)) {
      expect(r).toMatchObject({ status: "rate_limited", retryAfter: expect.any(Number) });
      expect((r as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    }
    expect(await eventsOf(t, userId)).toHaveLength(3);
    // The rating is the third answer's: the limited items did not move it.
    expect(out.serverAnswered).toBe(3);
    expect(out.rating).toBe((out.results[2] as { ratingAfter: number }).ratingAfter);

    // Out of tokens: the recorded three are still free to replay, the other two stay limited.
    const again = await authed.mutation(api.answers.submitBatch, { items: batch });
    expect(again.results.map((r) => r.status)).toEqual(["deduped", "deduped", "deduped", "rate_limited", "rate_limited"]);

    // A token a second: two seconds later the two go through, in order.
    vi.advanceTimersByTime(2001);
    const refilled = await authed.mutation(api.answers.submitBatch, { items: batch });
    expect(refilled.results.map((r) => r.status)).toEqual(["deduped", "deduped", "deduped", "recorded", "recorded"]);
    expect(refilled.results[3]).toMatchObject({ ratingBefore: out.rating });
    expect(await eventsOf(t, userId)).toHaveLength(5);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 5, serverAnswered: 5 });
  });

  it("limits an item after the quota ran out even if a later one is a twin of a limited one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId } = await setup();
    await spendAnswerQuota(t, userId, 1);
    const out = await authed.mutation(api.answers.submitBatch, {
      items: [item(1), item(2, "second"), item(2, "second")],
    });
    expect(out.results.map((r) => r.status)).toEqual(["recorded", "rate_limited", "rate_limited"]);
    expect(await eventsOf(t, userId)).toHaveLength(1);
  });

  it("limits nothing for an all-replay or all-rejected batch, even at zero tokens", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId } = await setup();
    await authed.mutation(api.answers.submitBatch, { items: items(1, 2) });
    await spendAnswerQuota(t, userId, 0, 2);
    const out = await authed.mutation(api.answers.submitBatch, {
      items: [item(1), item(2), { ...item(3), questionId: "con-9999" }],
    });
    expect(out.results.map((r) => r.status)).toEqual(["deduped", "deduped", "rejected"]);
  });
});

describe("a reset in progress", () => {
  it("scores a batch replayed over a retired copy once, then dedupes it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId, questionIds } = await setup();
    await insertHistory(t, userId, questionIds[0]!, RESET_BATCH * 3);
    const dup = items(1, 3);
    await authed.mutation(api.answers.submitBatch, { items: dup });
    vi.advanceTimersByTime(1000);
    expect(await authed.mutation(api.users.resetProgress, {})).toMatchObject({ done: false });
    vi.advanceTimersByTime(1000);
    // The pre-reset copies are still in the table: the replay counts as new...
    const first = await authed.mutation(api.answers.submitBatch, { items: dup });
    expect(first.results.map((r) => r.status)).toEqual(["recorded", "recorded", "recorded"]);
    expect(first.results[0]).toMatchObject({ ratingBefore: STARTING_ELO });
    expect(first.serverAnswered).toBe(3);
    // ...exactly once: the next replay finds the newest copies, not the retired ones.
    const second = await authed.mutation(api.answers.submitBatch, { items: dup });
    expect(second.results.map((r) => r.status)).toEqual(["deduped", "deduped", "deduped"]);
    expect(second.rating).toBe(first.rating);
    expect(await statsOf(t, userId)).toMatchObject({ answered: 3, rating: first.rating });
    // The rollup was dropped by the reset and rebuilt from this batch alone.
    expect((await progressOf(t, userId))!.recent.map((r) => r.eventId)).toEqual(["e-3", "e-2", "e-1"]);
  });
});

describe("the rollups", () => {
  it("writes progress and the histogram, once per batch", async () => {
    const { t, authed, userId } = await setup();
    await authed.mutation(api.answers.submitBatch, { items: items(1, 10) });
    const progress = (await progressOf(t, userId))!;
    // Correct answers only: question 3 and 6 and 9 were picked wrong.
    expect(progress.doneIds).toEqual(["con-0001", "con-0002", "con-0004", "con-0005", "con-0007", "con-0008", "con-0010"]);
    expect(progress.ratingSeries.points).toHaveLength(10);
    expect(progress.recent).toHaveLength(10);
    // Fewer than 20 answers: not in the histogram yet.
    expect(progress.histogramSlot).toBeUndefined();
    expect((await histogram(t)).total).toBe(0);

    const out = await authed.mutation(api.answers.submitBatch, { items: items(11, 15) });
    const after = (await progressOf(t, userId))!;
    expect(after.histogramSlot).toEqual({ shard: shardFor(userId), bucket: bucketForRating(out.rating) });
    const h = await histogram(t);
    expect(h.total).toBe(1);
    expect(h.buckets[bucketForRating(out.rating)]).toBe(1);

    // More answers move the player between bins, never counting them twice.
    await authed.mutation(api.answers.submitBatch, { items: items(26, 10) });
    expect((await histogram(t)).total).toBe(1);
  });

  it("the legacy answers:answer writes them too", async () => {
    const { t, authed, userId } = await setup();
    for (let i = 1; i <= 21; i++) {
      await authed.mutation(api.answers.answer, { questionId: publicId(i), picked: "yes", eventId: `legacy-${i}` });
    }
    expect((await progressOf(t, userId))!.doneIds).toHaveLength(21);
    expect((await histogram(t)).total).toBe(1);
  });

  it("does not add a replayed answer to progress twice", async () => {
    const { t, authed, userId } = await setup();
    await authed.mutation(api.answers.answer, { questionId: publicId(1), picked: "yes", eventId: "once" });
    await authed.mutation(api.answers.answer, { questionId: publicId(1), picked: "yes", eventId: "once" });
    const progress = (await progressOf(t, userId))!;
    expect(progress.recent).toHaveLength(1);
    expect(progress.ratingSeries.points).toHaveLength(1);
  });
});

describe("question ratings (#33)", () => {
  const statsRows = (t: Test) => t.run((ctx) => ctx.db.query("questionStats").collect());
  const rowFor = async (t: Test, id: number) => (await statsRows(t)).find((r) => r.questionId === publicId(id));

  it("one batch updates each touched question once, however many answers it holds", async () => {
    const { t, userId } = await setup();
    await place(t, userId);
    // Questions 1, 2 and 4 twice or more; 4's answers are wrong, 1 and 2 are right.
    const batch = [item(1, "a"), item(2, "b"), item(1, "c"), item(4, "d", { picked: "no" }), item(1, "e"), item(4, "f", { picked: "no" })];
    const m = await measure(t, userId, batch);
    expect(m.outcome.results.every((r) => r.status === "recorded")).toBe(true);
    // Three distinct questions: three index reads and three writes, not six.
    expect(m.counts.questionStatsWrites).toBe(3);
    const rows = await statsRows(t);
    expect(rows).toHaveLength(3);
    expect(await rowFor(t, 1)).toMatchObject({ attempts: 3, correct: 3 });
    expect(await rowFor(t, 2)).toMatchObject({ attempts: 1, correct: 1 });
    expect(await rowFor(t, 4)).toMatchObject({ attempts: 2, correct: 0 });
  });

  it("starts from the authored difficulty and applies the inverse update in order", async () => {
    const { t, authed, userId } = await setup();
    await place(t, userId);
    // Question 1 has difficulty 2 (1 + 1 % 4).
    const out = await authed.mutation(api.answers.submitBatch, { items: [item(1, "a"), item(1, "b", { picked: "no" })] });
    const [first, second] = out.results as { ratingBefore: number }[];
    let expected = authoredQuestionRating(2);
    expected = scoreQuestion(expected, first!.ratingBefore, true, 0).rating;
    expected = scoreQuestion(expected, second!.ratingBefore, false, 1).rating;
    const row = (await rowFor(t, 1))!;
    expect(row.rating).toBeCloseTo(expected, 10);
    expect(row).toMatchObject({ attempts: 2, correct: 1 });
  });

  it("accumulates across batches and users", async () => {
    const { t, authed, userId, newUser } = await setup();
    const other = await newUser();
    await place(t, userId);
    await place(t, other.userId);
    await authed.mutation(api.answers.submitBatch, { items: [item(1, "a")] });
    await other.authed.mutation(api.answers.submitBatch, { items: [item(1, "b", { picked: "no" })] });
    await authed.mutation(api.answers.submitBatch, { items: [item(1, "c")] });
    expect(await statsRows(t)).toHaveLength(1);
    expect(await rowFor(t, 1)).toMatchObject({ attempts: 3, correct: 2 });
  });

  it("a question everyone gets right sinks, and one everyone misses climbs", async () => {
    const { t, authed, userId, newUser } = await setup();
    const prior = authoredQuestionRating(2);
    const others = await Promise.all([1, 2, 3].map(newUser));
    for (const id of [userId, ...others.map((u) => u.userId)]) await place(t, id);
    const players = [authed, ...others.map((u) => u.authed)];
    for (let round = 0; round < 5; round++) {
      for (const [n, p] of players.entries()) {
        await p.mutation(api.answers.submitBatch, { items: [
          item(1, `r${round}-${n}`), // right
          item(2, `w${round}-${n}`, { picked: "no" }), // wrong
        ] });
      }
    }
    expect((await rowFor(t, 1))!.rating).toBeLessThan(prior);
    expect((await rowFor(t, 2))!.rating).toBeGreaterThan(authoredQuestionRating(3));
  });

  it("the legacy answers:answer updates it as a one-item batch", async () => {
    const { t, authed, userId } = await setup();
    await place(t, userId);
    await authed.mutation(api.answers.answer, { questionId: publicId(1), picked: "yes", eventId: "l1" });
    expect(await rowFor(t, 1)).toMatchObject({ attempts: 1, correct: 1 });
  });

  it("leaves it alone for a replay, a twin, a rejection and a rate-limited item", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { t, authed, userId } = await setup();
    await place(t, userId);
    await authed.mutation(api.answers.submitBatch, { items: [item(1, "a")] });
    const before = await statsRows(t);
    await spendAnswerQuota(t, userId, 0, 1);
    const out = await authed.mutation(api.answers.submitBatch, {
      items: [item(1, "a"), { ...item(2, "z"), questionId: "con-9999" }, item(3, "limited")],
    });
    expect(out.results.map((r) => r.status)).toEqual(["deduped", "rejected", "rate_limited"]);
    expect(await statsRows(t)).toEqual(before);
    // A twin of a pending item is one answer, not two.
    vi.advanceTimersByTime(5000);
    await authed.mutation(api.answers.submitBatch, { items: [item(4, "t"), item(4, "t")] });
    expect(await rowFor(t, 4)).toMatchObject({ attempts: 1 });
  });

  it("holds aggregates only: no player id, and no read of one", async () => {
    const { t, authed, userId } = await setup();
    await place(t, userId);
    await authed.mutation(api.answers.submitBatch, { items: items(1, 3) });
    for (const row of await statsRows(t)) {
      expect(Object.keys(row).sort()).toEqual(["_creationTime", "_id", "attempts", "correct", "questionId", "rating", "updatedAt"]);
    }
  });

  it("is written even for a long-time player whose rollup does not exist yet", async () => {
    const { t, newUser, questionIds } = await setup();
    const long = await newUser();
    await insertHistory(t, long.userId, questionIds[0]!, 50);
    await long.authed.mutation(api.answers.submitBatch, { items: [item(1, "a")] });
    expect(await rowFor(t, 1)).toMatchObject({ attempts: 1 });
  });

  it("ignores a player under the placement bar and counts one at it", async () => {
    const { t, authed, userId, newUser } = await setup();
    // Unplaced: the first 20 answers (the count before each is 0 to 19) leave it alone.
    for (let n = 0; n < HISTOGRAM_MIN_ANSWERS; n++) {
      await authed.mutation(api.answers.submitBatch, { items: [item(1, `u${n}`)] });
    }
    expect(await statsRows(t)).toEqual([]);
    expect(await statsOf(t, userId)).toMatchObject({ serverAnswered: HISTOGRAM_MIN_ANSWERS });
    // The 21st is the first from a player with 20 answers behind them.
    await authed.mutation(api.answers.submitBatch, { items: [item(1, "placed")] });
    expect(await rowFor(t, 1)).toMatchObject({ attempts: 1, correct: 1 });

    // The bar falls inside a batch: with 18 behind them, answers 19 and 20 are unplaced, 21 and 22 count.
    const mid = await newUser();
    await place(t, mid.userId, HISTOGRAM_MIN_ANSWERS - 2);
    const out = await mid.authed.mutation(api.answers.submitBatch, { items: [item(2, "m1"), item(2, "m2"), item(2, "m3"), item(2, "m4")] });
    expect(out.results.map((r) => r.status)).toEqual(Array(4).fill("recorded"));
    expect(await rowFor(t, 2)).toMatchObject({ attempts: 2, correct: 2 });
  });
});
