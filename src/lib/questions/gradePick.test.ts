import { describe, expect, it } from "vitest";
import { encodeQuestion, lazyQuestion } from "./bankCodec";
import type { LoadedBank } from "./fallback";
import { gradePick, isGradable } from "./gradePick";
import type { Question } from "./schema";

const full: Question = {
  id: "con-9001", text: "Question?", options: ["a", "b", "c", "d"],
  answer: "c", explanation: "Because c", source: { kind: "none" },
  category: "concepts", difficulty: 1, tags: [], answerAliases: [],
  status: "published", addedAt: "2026-01-01",
};
const redacted: Question = { ...full, answer: "", explanation: "" };
const keyed = encodeQuestion(full);
const bank: LoadedBank = {
  version: "v", generatedAt: "2026-01-01T00:00:00Z",
  questions: [lazyQuestion(keyed)], rows: [keyed],
};

describe("gradePick", () => {
  it("grades an answer-free question from its keyed bank row, synchronously", () => {
    const right = gradePick(redacted, "c", bank);
    expect(right.correct).toBe(true);
    expect(right.question.answer).toBe("c");
    expect(right.question.explanation).toBe("Because c");
    expect(gradePick(redacted, "a", bank).correct).toBe(false);
    expect(redacted.answer).toBe("");
  });

  it("grades a question that already carries its answer without a bank", () => {
    expect(gradePick(full, "c", null)).toEqual({ question: full, correct: true });
    expect(gradePick(full, "b", null).correct).toBe(false);
  });

  it("rejects a pick that is not an option", () => {
    expect(() => gradePick(redacted, "z", bank)).toThrow("Invalid option");
  });

  it("refuses when the bank is missing, lacks the row, or reads differently", () => {
    expect(() => gradePick(redacted, "c", null)).toThrow("unavailable");
    expect(() => gradePick(redacted, "c", { ...bank, rows: [], questions: [] })).toThrow("unavailable");
    expect(() => gradePick({ ...redacted, text: "Edited?" }, "c", bank)).toThrow("unavailable");
    expect(() =>
      gradePick({ ...redacted, options: ["b", "a", "c", "d"] }, "c", bank),
    ).toThrow("unavailable");
  });

  it("treats a different option count as a different question", () => {
    const longer = { ...redacted, options: ["a", "b", "c", "d", "e"] } as unknown as Question;
    const shorter = { ...redacted, options: ["a", "b", "c"] } as unknown as Question;
    expect(() => gradePick(longer, "c", bank)).toThrow("unavailable");
    expect(() => gradePick(shorter, "c", bank)).toThrow("unavailable");
  });
});

describe("isGradable", () => {
  it("accepts a question with its answer, or one the bank holds identically", () => {
    expect(isGradable(full, null)).toBe(true);
    expect(isGradable(redacted, bank)).toBe(true);
  });

  it("rejects an answer-free question the bank lacks, or reads differently", () => {
    expect(isGradable(redacted, null)).toBe(false);
    expect(isGradable({ ...redacted, id: "con-9999" }, bank)).toBe(false);
    expect(isGradable({ ...redacted, text: "Edited?" }, bank)).toBe(false);
    expect(isGradable({ ...redacted, options: ["a", "b", "c", "x"] }, bank)).toBe(false);
  });
});
