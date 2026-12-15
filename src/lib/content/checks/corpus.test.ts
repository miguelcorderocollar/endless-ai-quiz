import { describe, expect, it } from "vitest";

import { checkDuplicateIds, checkDuplicateQuestions, checkLengthBias, previewLengthBias } from "./corpus";
import { bank } from "./fixtures";

describe("checkDuplicateIds", () => {
  it("reports an id used twice, once per id, with the id as the finding id", () => {
    const questions = bank(4, (i) => (i < 3 ? { id: "lab-0007" } : {}));
    const findings = checkDuplicateIds(questions);
    expect(findings).toMatchObject([{ level: "error", id: "lab-0007", rule: "duplicate-id" }]);
    expect(findings[0]!.message).toContain("appears 3 times");
  });

  it("counts across statuses, so a draft cannot shadow a published id", () => {
    const questions = bank(2, (i) => ({ id: "lab-0001", status: i === 0 ? "published" : "draft" }));
    expect(checkDuplicateIds(questions)).toHaveLength(1);
  });

  it("passes distinct ids", () => {
    expect(checkDuplicateIds(bank(5))).toEqual([]);
  });
});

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

describe("previewLengthBias", () => {
  const biased = (i: number) => ({ text: `Which extra fact number ${i}?`, options: ["The very long correct option", "A", "B", "C"], answer: "The very long correct option", id: `lab-${String(i).padStart(4, "0")}` });
  const fair = bank(20);

  it("warns when publishing the review questions would tip the bank over", () => {
    const review = bank(40, (i) => ({ ...biased(100 + i), status: "review" }));
    const findings = previewLengthBias(fair, review);
    expect(findings).toMatchObject([{ level: "warn", id: "corpus", rule: "answer-length-preview" }]);
    expect(findings[0]!.message).toContain("40 question(s) in review");
  });

  it("is quiet when the review questions are fine", () => {
    expect(previewLengthBias(fair, bank(5, (i) => ({ id: `lab-${900 + i}`, status: "review" })))).toEqual([]);
  });

  it("leaves a bank that already fails to the error from checkLengthBias", () => {
    expect(previewLengthBias(bank(20, biased), bank(5, (i) => ({ ...biased(100 + i), status: "review" })))).toEqual([]);
  });
});
