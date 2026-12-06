import { expect, it } from "vitest";

import { questionSchema } from "./schema";

const base = {
  id: "hst-0001",
  text: "Which company released GPT-4 in March 2023?",
  options: ["OpenAI", "Google", "Meta", "Anthropic"],
  answer: "OpenAI",
  category: "history",
  difficulty: 2,
  explanation: "OpenAI released GPT-4 on 14 March 2023.",
  source: { kind: "none" },
  addedAt: "2026-01-01",
};

it("explains the id format with an example that the regex actually accepts (#72)", () => {
  const result = questionSchema.safeParse({ ...base, id: "hist-0001" });
  expect(result.success).toBe(false);
  const message = result.error!.issues[0]!.message;
  expect(message).toContain("three lowercase letters");
  const example = /'([^']+)'/.exec(message)![1]!;
  expect(example).toBe("hst-0001");
  expect(questionSchema.safeParse({ ...base, id: example }).success).toBe(true);
});
