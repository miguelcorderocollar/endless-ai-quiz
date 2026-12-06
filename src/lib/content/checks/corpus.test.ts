import { describe, expect, it } from "vitest";

import { checkDuplicateQuestions, checkLengthBias } from "./corpus";
import { bank } from "./fixtures";

describe("checkDuplicateQuestions", () => {
  it("reports the same text once normalized, with the count", () => {
    const questions = bank(3, (i) => (i < 2 ? { text: i === 0 ? "Who built Café Zero?" : "who  built cafe zero?" } : {}));
    const findings = checkDuplicateQuestions(questions);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ id: "corpus", rule: "duplicate-question" });
    expect(findings[0]!.message).toContain("appears 2 times");
  });

  it("passes distinct questions", () => {
    expect(checkDuplicateQuestions(bank(5))).toEqual([]);
  });
});

describe("checkLengthBias", () => {
  const long = (i: number) => ({
    options: ["The very long correct option", "A", "B", "C"],
    answer: "The very long correct option",
    id: `lab-${String(i).padStart(4, "0")}`,
  });

  it("reports a correct answer averaging over 1.25x a wrong option", () => {
    const findings = checkLengthBias(bank(20, long));
    expect(findings).toMatchObject([{ id: "corpus", rule: "answer-length" }]);
    expect(findings[0]!.message).toContain("28.00x");
  });

  it("ignores a small bank, where the average means nothing", () => {
    expect(checkLengthBias(bank(19, long))).toEqual([]);
  });

  it("passes when lengths are even", () => {
    expect(checkLengthBias(bank(20))).toEqual([]);
  });
});
