import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { grade, presentOptions } from "../quiz/core";
import { answerKeyFor, decodeRow, encodeQuestion, revealAnswer } from "../questions/bankCodec";
import { parseBankFile, parseBankFileStrict } from "../questions/bankFile";

import { buildBankBundle, readPublishedBank } from "./bankBundle";

const dir = join(import.meta.dirname, "..", "..", "..", "content", "questions");

describe("the bank codec over the full bank", () => {
  const { questions } = readPublishedBank(dir);
  const bundle = buildBankBundle(dir, "2026-01-01T00:00:00.000Z");

  const withoutAliases = questions.map((q) => ({ ...q, answerAliases: [] }));

  it("decodes every row back to the original question, aliases dropped", () => {
    expect(parseBankFileStrict(bundle)).toEqual(withoutAliases);
  });

  it("loads lazily to the same questions", () => {
    const lazy = parseBankFile(bundle);
    expect(lazy).toHaveLength(questions.length);
    // Reading a field resolves it; spreading reads every getter.
    expect(lazy.map((q) => ({ ...q }))).toEqual(withoutAliases);
  });

  it("grades every question through the core, by key, without the plain answer", () => {
    expect(bundle.questions).toHaveLength(questions.length);
    bundle.questions.forEach((row, i) => {
      const plain = questions[i]!;
      expect(row.id).toBe(plain.id);
      expect(row).not.toHaveProperty("answer");
      expect(row).not.toHaveProperty("answerAliases");
      for (const option of row.options) {
        const keyed = grade(row, option);
        const direct = grade(plain, option);
        expect(keyed).toEqual(direct);
        expect(keyed.correct).toBe(option === plain.answer);
      }
      expect(presentOptions(row, i)).toEqual(presentOptions(plain, i));
    });
  });

  it("stamps generatedAt from the content, not the clock", () => {
    const a = buildBankBundle(dir).generatedAt;
    expect(Date.parse(a)).not.toBeNaN();
    expect(buildBankBundle(dir).generatedAt).toBe(a);
  });

  it("keys the same answer differently per question", () => {
    expect(answerKeyFor("aaa-0001", "Yes")).not.toBe(answerKeyFor("aaa-0002", "Yes"));
  });

  it("refuses a row whose key matches no option", () => {
    const row = { ...encodeQuestion(questions[0]!), answerKey: "0".repeat(64) };
    expect(revealAnswer(row)).toBeNull();
    expect(decodeRow(row)).toBeNull();
    expect(parseBankFileStrict({ questions: [row] })).toEqual([]);
    // A bank whose sampled keys all fail is refused whole (#194). A stray row
    // inside a good bank is kept by the lazy load and skipped by the draw
    // (bankFile.test.ts).
    expect(parseBankFile({ questions: [row] })).toEqual([]);
    expect(grade(row, row.options[0]!)).toEqual({ correct: false, answer: "" });
  });
});
