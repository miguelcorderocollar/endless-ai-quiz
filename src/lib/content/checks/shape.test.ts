import { describe, expect, it } from "vitest";

import { LENGTH_CAPS } from "../../questions/schema";
import { question } from "./fixtures";
import { checkShape } from "./shape";

const rules = (q = question()) => checkShape(q).map((f) => f.rule);

describe("checkShape", () => {
  it("passes a well-formed question", () => {
    expect(checkShape(question())).toEqual([]);
  });

  it("reports a field over its length cap", () => {
    expect(rules(question({ text: "x".repeat(LENGTH_CAPS.text + 1) }))).toEqual(["too-long"]);
  });

  it("reports options that are identical once normalized", () => {
    expect(rules(question({ options: ["OpenAI", "openai", "Meta", "Anthropic"] }))).toContain("duplicate-option");
  });

  it("reports an answer that matches no option, or more than one", () => {
    expect(rules(question({ answer: "Mistral" }))).toContain("answer-integrity");
    expect(rules(question({ options: ["OpenAI", "OpenAI", "Meta", "Anthropic"] }))).toContain("answer-integrity");
    expect(checkShape(question({ answer: "Mistral" }))[0]!.message).toContain("matched 0");
  });

  it("reports an id prefix that does not match the category", () => {
    const [finding] = checkShape(question({ id: "hst-0001" }));
    expect(finding).toMatchObject({
      level: "error",
      rule: "id-prefix",
      id: "hst-0001",
      message: 'id prefix "hst" does not match category "labs" (expected "lab")',
    });
  });

  it("reports filler options", () => {
    const q = question({ options: ["OpenAI", "Google", "Meta", "None of the above"] });
    expect(rules(q)).toEqual(["filler-option"]);
  });

  it("reports an option that contains another, but ignores short ones", () => {
    expect(rules(question({ options: ["OpenAI", "Google", "Google Brain", "Meta"] }))).toEqual(["superstring-option"]);
    expect(rules(question({ options: ["OpenAI", "AI2", "AI2 Labs", "Meta"] }))).toEqual([]);
  });
});
