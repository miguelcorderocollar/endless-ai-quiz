import { expect, it } from "vitest";

import { checkDistractors } from "./distractors";
import { question } from "./fixtures";

it("flags bare quantities mixed with prose, not all-quantity or all-prose options", () => {
  const mixed = question({ options: ["1,000", "2 million", "Many", "Few"], answer: "Many" });
  expect(checkDistractors(mixed)).toMatchObject([{ level: "error", rule: "mixed-option-types" }]);
  const numbers = question({ options: ["1,000", "2 million", "3 billion", "4%"], answer: "1,000" });
  expect(checkDistractors(numbers)).toEqual([]);
  expect(checkDistractors(question())).toEqual([]);
});
