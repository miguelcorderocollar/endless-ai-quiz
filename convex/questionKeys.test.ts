/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import schema from "./schema";
import { keyFieldsOf } from "./lib/questionKeys";

/**
 * `questionKeys` (#239): the slim grading rows `questions:sync` and `prune`
 * keep in step with `questions`. The grading itself, and its fallback while a
 * key is missing, are in `submitBatch.test.ts`.
 */

const modules = import.meta.glob("./**/*.*s");

const row = (id: string, over: Record<string, unknown> = {}) => ({
  questionId: id,
  text: `Question ${id}?`,
  options: ["OpenAI", "Google", "Meta", "Anthropic"],
  answer: "OpenAI",
  category: "labs",
  difficulty: 2,
  explanation: "Because.",
  source: { kind: "none" as const },
  tags: [],
  addedAt: "2026-01-01",
  ...over,
});

const sync = (t: ReturnType<typeof convexTest>, questions: ReturnType<typeof row>[]) =>
  t.mutation(internal.questions.sync, { commit: "abc1234", questions });
const keys = (t: ReturnType<typeof convexTest>) =>
  t.run(async (ctx) => (await ctx.db.query("questionKeys").collect()).sort((a, b) => a.questionId.localeCompare(b.questionId)));
const questions = (t: ReturnType<typeof convexTest>) =>
  t.run(async (ctx) => (await ctx.db.query("questions").collect()).sort((a, b) => a.questionId.localeCompare(b.questionId)));

describe("questionKeys follow questions:sync", () => {
  it("writes a key per question, with just what grading needs", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002", { answer: "Google", category: "history", difficulty: 4 })]);
    const [k1, k2] = await keys(t);
    const [q1, q2] = await questions(t);
    expect(k1).toMatchObject({ questionId: "lab-0001", questionDocId: q1!._id, answer: "OpenAI", category: "labs", difficulty: 2, status: "published" });
    expect(k2).toMatchObject({ questionId: "lab-0002", questionDocId: q2!._id, answer: "Google", category: "history", difficulty: 4, status: "published" });
    // Slim: no text, options, explanation or source.
    expect(Object.keys(k1!).sort()).toEqual(
      ["_creationTime", "_id", "answer", "category", "difficulty", "questionDocId", "questionId", "status"],
    );
  });

  it("patches a key when its question's grading fields change, and leaves it alone otherwise", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001")]);
    const before = (await keys(t))[0]!;

    // A text-only change moves nothing a key holds.
    expect(await sync(t, [row("lab-0001", { text: "A reworded question?" })])).toMatchObject({ updated: 1, keysWritten: 0 });
    expect((await keys(t))[0]).toEqual(before);

    expect(await sync(t, [row("lab-0001", { answer: "Google", difficulty: 3, category: "history" })])).toMatchObject({ updated: 1, keysWritten: 1 });
    expect((await keys(t))[0]).toMatchObject({ _id: before._id, answer: "Google", difficulty: 3, category: "history", status: "published" });
    expect(await keys(t)).toHaveLength(1);
  });

  it("fills the keys of questions that did not change, which is what the first publish after the table ships does", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002")]);
    await t.run(async (ctx) => { for (const k of await ctx.db.query("questionKeys").collect()) await ctx.db.delete(k._id); });
    expect(await keys(t)).toEqual([]);
    expect(await sync(t, [row("lab-0001"), row("lab-0002")])).toEqual({ inserted: 0, updated: 0, unchanged: 2, keysWritten: 2 });
    expect(await keys(t)).toHaveLength(2);
    // And it is stable: a second publish writes nothing.
    expect(await sync(t, [row("lab-0001"), row("lab-0002")])).toEqual({ inserted: 0, updated: 0, unchanged: 2, keysWritten: 0 });
  });

  it("repairs a stale key, including one that points at another question row", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001")]);
    await t.run(async (ctx) => {
      const k = (await ctx.db.query("questionKeys").first())!;
      await ctx.db.patch(k._id, { answer: "Meta", difficulty: 4, status: "archived" });
    });
    expect(await sync(t, [row("lab-0001")])).toMatchObject({ unchanged: 1, keysWritten: 1 });
    const [q] = await questions(t);
    const stored = (await keys(t))[0]!;
    expect({ ...stored, _id: undefined, _creationTime: undefined }).toEqual({ ...keyFieldsOf(q!), _id: undefined, _creationTime: undefined });
  });

  it("a question republished after being archived gets a published key again", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002")]);
    await t.mutation(internal.questions.prune, { keepIds: ["lab-0001"] });
    expect((await keys(t)).map((k) => k.status)).toEqual(["published", "archived"]);
    await sync(t, [row("lab-0001"), row("lab-0002")]);
    expect((await keys(t)).map((k) => k.status)).toEqual(["published", "published"]);
  });
});

describe("questionKeys follow questions:prune and purgeArchived", () => {
  it("archives the key of every question that left the bank", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002"), row("lab-0003")]);
    expect(await t.mutation(internal.questions.prune, { keepIds: ["lab-0001"] })).toEqual({ archived: 2, keysArchived: 2 });
    expect((await keys(t)).map((k) => [k.questionId, k.status])).toEqual([
      ["lab-0001", "published"], ["lab-0002", "archived"], ["lab-0003", "archived"],
    ]);
    // Idempotent.
    expect(await t.mutation(internal.questions.prune, { keepIds: ["lab-0001"] })).toEqual({ archived: 0, keysArchived: 0 });
  });

  it("also retires a published key whose question was already archived by something else", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002")]);
    await t.run(async (ctx) => {
      const q = await ctx.db.query("questions").withIndex("by_questionId", (x) => x.eq("questionId", "lab-0002")).unique();
      await ctx.db.patch(q!._id, { status: "archived" });
    });
    expect(await t.mutation(internal.questions.prune, { keepIds: ["lab-0001"] })).toEqual({ archived: 0, keysArchived: 1 });
    expect((await keys(t)).map((k) => k.status)).toEqual(["published", "archived"]);
  });

  it("purging an archived question deletes its key, and never touches a published one", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002")]);
    await t.mutation(internal.questions.prune, { keepIds: ["lab-0001"] });
    expect(await t.mutation(internal.questions.purgeArchived, { ids: ["lab-0001", "lab-0002"] })).toEqual({ removed: 1, skipped: 1 });
    expect((await keys(t)).map((k) => k.questionId)).toEqual(["lab-0001"]);
    expect((await questions(t)).map((q) => q.questionId)).toEqual(["lab-0001"]);
  });
});

describe("questions:keysDrift", () => {
  it("counts published questions without a matching key, and published keys without a question", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row("lab-0001"), row("lab-0002"), row("lab-0003")]);
    expect(await t.query(internal.questions.keysDrift, {})).toEqual({ missingOrStale: 0, extra: 0 });
    await t.run(async (ctx) => {
      const all = await ctx.db.query("questionKeys").collect();
      await ctx.db.delete(all.find((k) => k.questionId === "lab-0001")!._id);
      await ctx.db.patch(all.find((k) => k.questionId === "lab-0002")!._id, { answer: "Meta" });
      const q = await ctx.db.query("questions").withIndex("by_questionId", (x) => x.eq("questionId", "lab-0003")).unique();
      await ctx.db.patch(q!._id, { status: "archived" });
    });
    expect(await t.query(internal.questions.keysDrift, {})).toEqual({ missingOrStale: 2, extra: 1 });
    await sync(t, [row("lab-0001"), row("lab-0002"), row("lab-0003")]);
    expect(await t.query(internal.questions.keysDrift, {})).toEqual({ missingOrStale: 0, extra: 0 });
  });
});
