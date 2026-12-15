/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";

import { internal } from "./_generated/api";
import schema from "./schema";
import { LENGTH_CAPS } from "../src/lib/questions/limits";

const modules = import.meta.glob("./**/*.*s");

const row = (over: Record<string, unknown> = {}) => ({
  questionId: "lab-0001",
  text: "Which company released GPT-4 in March 2023?",
  options: ["OpenAI", "Google", "Meta", "Anthropic"],
  answer: "OpenAI",
  category: "labs",
  difficulty: 2,
  explanation: "OpenAI released GPT-4 on 14 March 2023.",
  source: { kind: "none" as const },
  tags: [],
  addedAt: "2026-01-01",
  ...over,
});

const sync = (t: ReturnType<typeof convexTest>, questions: ReturnType<typeof row>[]) =>
  t.mutation(internal.questions.sync, { commit: "abc1234", questions });

const stored = (t: ReturnType<typeof convexTest>) => t.run((ctx) => ctx.db.query("questions").collect());

describe("questions:sync invariants (#72)", () => {
  it("still inserts, patches and leaves rows alone", async () => {
    const t = convexTest(schema, modules);
    expect(await sync(t, [row(), row({ questionId: "lab-0002" })])).toEqual({ inserted: 2, updated: 0, unchanged: 0, keysWritten: 2 });
    expect(await sync(t, [row({ explanation: "OpenAI released GPT-4 on 14 March 2023, to the public." }), row({ questionId: "lab-0002" })])).toEqual({
      inserted: 0,
      updated: 1,
      unchanged: 1,
      keysWritten: 0,
    });
    expect(await stored(t)).toHaveLength(2);
  });

  it("throws a ConvexError, so production does not redact the reason", async () => {
    const t = convexTest(schema, modules);
    const err = await sync(t, [row({ answer: "nope" })]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConvexError);
    expect((err as ConvexError<string>).data).toContain("lab-0001: answer is not one of the options");
  });

  it("refuses a question without four options", async () => {
    const t = convexTest(schema, modules);
    await expect(sync(t, [row({ options: ["OpenAI", "Google", "Meta"] })])).rejects.toThrow(
      "lab-0001: has 3 options, needs exactly 4",
    );
    await expect(sync(t, [row({ options: ["a", "b", "c", "d", "OpenAI"] })])).rejects.toThrow("has 5 options");
    expect(await stored(t)).toEqual([]);
  });

  it("refuses an answer that is not one of the options", async () => {
    const t = convexTest(schema, modules);
    await expect(sync(t, [row({ answer: "Mistral" })])).rejects.toThrow("lab-0001: answer is not one of the options");
    expect(await stored(t)).toEqual([]);
  });

  it("refuses text, an option or an explanation over its length cap", async () => {
    const t = convexTest(schema, modules);
    const long = (n: number) => "x".repeat(n + 1);
    await expect(sync(t, [row({ text: long(LENGTH_CAPS.text) })])).rejects.toThrow("text is 201 characters, cap is 200");
    await expect(sync(t, [row({ options: ["OpenAI", "Google", "Meta", long(LENGTH_CAPS.option)] })])).rejects.toThrow(
      "option D is 81 characters, cap is 80",
    );
    await expect(sync(t, [row({ explanation: long(LENGTH_CAPS.explanation) })])).rejects.toThrow(
      "explanation is 501 characters, cap is 500",
    );
    expect(await stored(t)).toEqual([]);
  });

  it("refuses a batch that names one id twice, instead of inserting both", async () => {
    const t = convexTest(schema, modules);
    await expect(sync(t, [row(), row({ text: "Which lab released GPT-4 in March 2023?" })])).rejects.toThrow(
      "lab-0001: appears twice in the batch",
    );
    expect(await stored(t)).toEqual([]);
  });

  it("writes nothing from a batch when any row in it is bad, and lists every problem", async () => {
    const t = convexTest(schema, modules);
    const err = await sync(t, [row(), row({ questionId: "lab-0002", answer: "nope" }), row({ questionId: "lab-0003", options: ["a"] })]).catch(
      (e: Error) => e.message,
    );
    expect(err).toContain("lab-0002: answer is not one of the options");
    expect(err).toContain("lab-0003: has 1 options");
    expect(err).not.toContain("lab-0001");
    expect(await stored(t)).toEqual([]);
  });

  it("does not touch rows that were already stored when a later batch is refused", async () => {
    const t = convexTest(schema, modules);
    await sync(t, [row()]);
    await expect(sync(t, [row({ answer: "nope" })])).rejects.toThrow();
    expect((await stored(t))[0]).toMatchObject({ answer: "OpenAI", status: "published" });
  });
});
