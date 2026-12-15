import { expect, it } from "vitest";

import { staticFindings } from ".";
import { bank, question } from "./fixtures";
import { coverageReport } from "../report";

it("reports per-question findings question by question, then corpus findings", () => {
  const questions = [
    question({ id: "lab-0001", text: "Which lab currently leads the table?", answer: "Mistral" }),
    question({ id: "lab-0002", text: "Which lab currently leads the table?", options: ["1", "Two", "Three", "Four"], answer: "Two" }),
  ];
  expect(staticFindings(questions).map((f) => `${f.id} ${f.rule}`)).toEqual([
    "lab-0001 answer-integrity",
    "lab-0001 volatility",
    "lab-0002 mixed-option-types",
    "lab-0002 volatility",
    "corpus duplicate-question",
  ]);
});

it("fails on a duplicate id, even when one row is only a draft", () => {
  const questions = [
    question({ id: "lab-0001", text: "Which lab released the first model?" }),
    question({ id: "lab-0001", text: "Which lab released the second model?", status: "draft" }),
  ];
  expect(staticFindings(questions).map((f) => `${f.id} ${f.rule} ${f.level}`)).toEqual(["lab-0001 duplicate-id error"]);
});

it("judges the answer-length bias on published questions only, and previews it with those in review", () => {
  const long = (i: number, status: "draft" | "review") => ({
    id: `lab-${String(100 + i).padStart(4, "0")}`,
    text: `Which of these is the extra fact number ${i}?`,
    status,
    options: ["The very long correct option", "A", "B", "C"],
    answer: "The very long correct option",
  });
  const published = bank(30, (i) => {
    const options = ["same1", "same2", "same3", "same4"];
    options[i % 4] = "right";
    return { options, answer: "right" };
  });
  const drafts = bank(60, (i) => long(i, "draft"));
  expect(staticFindings([...published, ...drafts])).toEqual([]);
  const review = bank(60, (i) => long(i, "review"));
  expect(staticFindings([...published, ...review]).map((f) => `${f.rule} ${f.level}`)).toEqual(["answer-length-preview warn"]);
  const shipped = bank(30, (i) => long(i, "draft")).map((q) => ({ ...q, status: "published" as const }));
  expect(staticFindings(shipped).map((f) => `${f.rule} ${f.level}`)).toEqual(["answer-length error"]);
});

it("passes a clean bank", () => {
  const questions = bank(30, (i) => {
    const options = ["same1", "same2", "same3", "same4"];
    options[i % 4] = "right";
    return { options, answer: "right" };
  });
  expect(staticFindings(questions)).toEqual([]);
});

it("coverageReport counts published questions per category and notes thin ones", () => {
  const lines = coverageReport([question(), question({ id: "lab-0002", status: "draft" })]);
  expect(lines).toContain("  labs                 1     2   0   1   0   0   0");
  expect(lines).toContain("  published            1");
  expect(lines.some((l) => l.startsWith("  below 150 target"))).toBe(true);
});
