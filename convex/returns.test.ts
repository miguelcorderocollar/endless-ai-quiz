/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";

import { api, internal } from "./_generated/api";
import schema from "./schema";
import { STARTING_ELO } from "../src/lib/quiz/elo";

/**
 * `returns` validators (#179). A validator that disagrees with what a function
 * actually returns throws in production, so every validator added in #179 is
 * driven here down each of its return branches. convex-test runs the same
 * check the deployment does (`validateReturnValue` on every query, mutation
 * and action), so a mismatch fails these specs rather than a live call.
 */

const modules = import.meta.glob("./**/*.*s");

const fixture = (questionId: string, category = "concepts") => ({
  questionId, text: `${questionId}?`, options: ["yes", "no", "maybe", "never"], answer: "yes",
  category, difficulty: 1, explanation: "Fixture",
  source: { kind: "wikipedia" as const, title: "Fixture", label: "Wikipedia" },
  tags: ["t"], addedAt: "2026-01-01",
});

async function setup(user: { isAnonymous?: boolean; handle?: string; role?: "user" | "admin" } = {}) {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const userId = await t.run((ctx) => ctx.db.insert("users", { email: "r@example.com", ...user }));
  await t.run(async (ctx) => {
    await ctx.db.insert("questions", { ...fixture("con-r1"), status: "published", updatedAt: 1 });
    await ctx.db.insert("questions", { ...fixture("hst-r2", "history"), status: "published", updatedAt: 1 });
    await ctx.db.insert("questions", { ...fixture("hst-r3", "history"), status: "archived", updatedAt: 1 });
  });
  return { t, userId, authed: t.withIdentity({ subject: userId }) };
}

describe("guest branches", () => {
  it("return null or empty for a caller with no identity", async () => {
    const { t } = await setup();
    expect(await t.query(api.users.me, {})).toBeNull();
    expect(await t.query(api.answers.myStats, {})).toBeNull();
    expect(await t.query(api.answers.myCompleted, {})).toEqual([]);
    expect(await t.query(api.answers.myRecent, {})).toEqual([]);
    expect(await t.query(api.stats.history, {})).toEqual([]);
    expect(await t.query(api.users.resetStatus, {})).toEqual({ pending: false });
  });

  it("returns null from me for an identity whose user row is gone", async () => {
    const { t, userId, authed } = await setup();
    await t.run((ctx) => ctx.db.delete(userId));
    expect(await authed.query(api.users.me, {})).toBeNull();
  });
});

describe("signed-in branches", () => {
  it("me reports missing profile fields as null and defaults", async () => {
    const { authed } = await setup();
    expect(await authed.query(api.users.me, {})).toEqual({
      handle: null, displayName: null, role: "user", isAnonymous: false,
    });
  });

  it("me reports a legacy anonymous admin row", async () => {
    const { authed } = await setup({ isAnonymous: true, handle: "player-abcd", role: "admin" });
    expect(await authed.query(api.users.me, {})).toEqual({
      handle: "player-abcd", displayName: null, role: "admin", isAnonymous: true,
    });
  });

  it("ensureProfile backfills once and is idempotent", async () => {
    const { authed } = await setup();
    expect(await authed.mutation(api.users.ensureProfile, {})).toEqual({ ok: true });
    expect(await authed.mutation(api.users.ensureProfile, {})).toEqual({ ok: true });
    expect(await authed.query(api.users.me, {})).toMatchObject({ role: "user", handle: expect.stringMatching(/^player-/) });
  });

  it("empty account: stats null, lists empty, ensureStats creates nothing", async () => {
    const { authed } = await setup();
    expect(await authed.query(api.answers.myStats, {})).toBeNull();
    expect(await authed.query(api.answers.myCompleted, {})).toEqual([]);
    expect(await authed.query(api.answers.myRecent, { limit: 5 })).toEqual([]);
    expect(await authed.query(api.stats.history, {})).toEqual([]);
    expect(await authed.mutation(api.answers.ensureStats, {})).toEqual({ created: false });
    expect(await authed.mutation(api.users.resetProgress, {})).toEqual({ events: 0, stats: 0, done: true });
  });

  it("played account: every read returns its populated shape", async () => {
    const { authed } = await setup();
    await authed.mutation(api.answers.answer, { questionId: "con-r1", picked: "yes", eventId: "e1" });
    await authed.mutation(api.answers.answer, { questionId: "hst-r2", picked: "no", eventId: "e2" });

    // The whole stored doc, system fields and optional fields included.
    const stats = await authed.query(api.answers.myStats, {});
    expect(stats).toMatchObject({
      _id: expect.any(String), _creationTime: expect.any(Number),
      answered: 2, correct: 1, serverAnswered: 2, streak: 0, bestStreak: 1,
    });
    expect(await authed.query(api.answers.myCompleted, {})).toEqual(["con-r1"]);
    expect(await authed.query(api.answers.myRecent, {})).toEqual([
      { questionId: "hst-r2", correct: false, createdAt: expect.any(Number) },
      { questionId: "con-r1", correct: true, createdAt: expect.any(Number) },
    ]);
    const history = await authed.query(api.stats.history, {});
    expect(history).toHaveLength(2);
    expect(history[0]).toEqual({ t: expect.any(Number), r: expect.any(Number) });
    expect(await authed.mutation(api.answers.ensureStats, {})).toEqual({ created: false });

    expect(await authed.mutation(api.users.resetProgress, {})).toEqual({ events: 2, stats: 1, done: true });
    expect(await authed.query(api.answers.myStats, {})).toBeNull();
  });

  it("myStats returns a seeded legacy rollup with no serverAnswered", async () => {
    const { t, userId, authed } = await setup();
    await t.run((ctx) => ctx.db.insert("userStats", {
      userId, rating: STARTING_ELO, answered: 3, correct: 3, streak: 0, bestStreak: 0,
      byCategory: [{ category: "imported", answered: 3, correct: 3 }], seeded: true, updatedAt: 1,
    }));
    expect(await authed.query(api.answers.myStats, {})).toMatchObject({ seeded: true, answered: 3 });
  });

  it("ensureStats rebuilds a missing rollup from events", async () => {
    const { t, userId, authed } = await setup();
    await authed.mutation(api.answers.answer, { questionId: "con-r1", picked: "yes", eventId: "e1" });
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("userStats").collect();
      for (const row of rows) await ctx.db.delete(row._id);
    });
    expect(await authed.mutation(api.answers.ensureStats, {})).toEqual({ created: true });
    expect(await t.run((ctx) => ctx.db.query("userStats")
      .withIndex("by_user", (q) => q.eq("userId", userId)).unique())).toMatchObject({ answered: 1 });
  });
  // history's downsample branch (> 500 points) is driven in limits.test.ts.
});

describe("question counts and the publish pipeline", () => {
  it("counts only published rows per category", async () => {
    const { t } = await setup();
    const counts = await t.query(api.questions.counts, {});
    expect([...counts].sort((a, b) => a.category.localeCompare(b.category))).toEqual([
      { category: "concepts", count: 1 }, { category: "history", count: 1 },
    ]);
  });

  it("sync, prune and purgeArchived return their tallies", async () => {
    const { t } = await setup();
    // con-r1 unchanged, hst-r2 changed source, new con-r4 inserted, hst-r3
    // (archived) republished as unchanged content but a status change.
    const bank = [
      fixture("con-r1"),
      { ...fixture("hst-r2", "history"), source: { kind: "url" as const, url: "https://example.com", label: "Example" } },
      fixture("hst-r3", "history"),
      { ...fixture("con-r4"), source: { kind: "none" as const } },
    ];
    expect(await t.mutation(internal.questions.sync, { commit: "abc", questions: bank }))
      .toEqual({ inserted: 1, updated: 2, unchanged: 1, keysWritten: 4 });
    expect(await t.mutation(internal.questions.sync, { questions: bank }))
      .toEqual({ inserted: 0, updated: 0, unchanged: 4, keysWritten: 0 });

    expect(await t.mutation(internal.questions.prune, { keepIds: ["con-r1", "con-r4"] }))
      .toEqual({ archived: 2, keysArchived: 2 });
    expect(await t.mutation(internal.questions.purgeArchived, { ids: ["hst-r2", "con-r1", "nope-0000"] }))
      .toEqual({ removed: 1, skipped: 2 });
  });
});
