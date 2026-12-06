import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { grade, presentOptions } from "@/lib/quiz/core";

import { buildBankBundle, readPublishedBank } from "./bankBundle";
import { answerKeyFor, decodeRow, decodeText, encodeQuestion, encodeText, revealAnswer } from "./bankCodec";
import { parseBankFile, parseBankFileStrict } from "./bankFile";
import { sha256Hex } from "./sha256";

const dir = join(import.meta.dirname, "..", "..", "..", "content", "questions");

describe("sha256Hex", () => {
  it("matches the standard test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    // Two blocks, so the padding crosses a block boundary.
    expect(sha256Hex("a".repeat(64))).toBe("ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb");
  });
});

describe("text encoding", () => {
  it.each(["", "a", "ab", "abc", "Café — naïve 😀", "Ελληνικά"])("round-trips %j", (text) => {
    expect(decodeText(encodeText(text))).toBe(text);
  });

  it("rejects what is not base64", () => {
    expect(decodeText("@@@")).toBeNull();
  });
});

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
    // The lazy load keeps it, but it cannot be answered right.
    const [lazy] = parseBankFile({ questions: [row] });
    expect(lazy?.answer).toBe("");
    expect(grade(row, row.options[0]!)).toEqual({ correct: false, answer: "" });
  });
});
