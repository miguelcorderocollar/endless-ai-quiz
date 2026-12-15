import { describe, expect, it } from "vitest";

import { LENGTH_CAPS, OPTION_COUNT, syncViolations } from "./limits";

const ok = { text: "Which?", options: ["a", "b", "c", "d"], answer: "a", explanation: "Because." };

describe("syncViolations", () => {
  it("accepts a question that meets every invariant", () => {
    expect(syncViolations(ok)).toEqual([]);
  });

  it("flags the option count, a stray answer and each over-long field", () => {
    expect(syncViolations({ ...ok, options: ["a", "b"] })).toEqual([`has 2 options, needs exactly ${OPTION_COUNT}`]);
    expect(syncViolations({ ...ok, answer: "z" })).toEqual(["answer is not one of the options"]);
    expect(syncViolations({ ...ok, text: "x".repeat(LENGTH_CAPS.text + 1) })).toHaveLength(1);
  });

  it("allows fields exactly at their caps", () => {
    const edge = { text: "x".repeat(LENGTH_CAPS.text), options: ["a", "b", "c", "d".repeat(LENGTH_CAPS.option)], answer: "a", explanation: "e".repeat(LENGTH_CAPS.explanation) };
    expect(syncViolations(edge)).toEqual([]);
  });
});
