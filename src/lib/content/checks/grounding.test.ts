import { describe, expect, it, vi } from "vitest";

import { checkBody, checkLead, checkNoSource, offlineMiss } from "./grounding";
import { question } from "./fixtures";

describe("checkLead", () => {
  const q = question({ answer: "OpenAI", answerAliases: ["Open AI"] });

  it("passes when the lead has the answer or an alias, ignoring case and accents", () => {
    expect(checkLead(q, { ok: true, intro: "GPT-4 was made by OPENAI." })).toBeNull();
    expect(checkLead(q, { ok: true, intro: "Made by Open AI." })).toBeNull();
  });

  it("reports a miss when the lead lacks the answer", () => {
    expect(checkLead(q, { ok: true, intro: "Unrelated lead." })).toBe("miss");
  });

  it("errors when the page could not be read", () => {
    expect(checkLead(q, { ok: false, reason: "no wikipedia article" })).toMatchObject({
      level: "error",
      rule: "ungrounded",
      message: "wikipedia check failed, no wikipedia article",
    });
  });
});

describe("checkBody", () => {
  const q = question();

  it("downgrades a lead miss to a warning when the body has the answer", async () => {
    const finding = await checkBody(q, async () => "...built by OpenAI in 2023...");
    expect(finding).toMatchObject({ level: "warn", rule: "weak-grounding" });
  });

  it("errors when the answer is nowhere in the article", async () => {
    expect(await checkBody(q, async () => "nothing relevant")).toMatchObject({ level: "error", rule: "ungrounded" });
  });

  it("errors when the article cannot be fetched", async () => {
    const finding = await checkBody(q, vi.fn().mockResolvedValue(null));
    expect(finding.message).toBe('could not read the full article for "GPT-4"');
  });

  it("refuses a question that has no Wikipedia source", async () => {
    await expect(checkBody(question({ source: { kind: "none" } }), async () => "")).rejects.toThrow("not a wikipedia source");
  });
});

describe("checkNoSource / offlineMiss", () => {
  it("requires a long enough explanation when there is no source", () => {
    const none = { kind: "none" } as const;
    expect(checkNoSource(question({ source: none, explanation: "x".repeat(59) }))).toMatchObject([{ rule: "ungrounded" }]);
    expect(checkNoSource(question({ source: none, explanation: "x".repeat(60) }))).toEqual([]);
    expect(checkNoSource(question({ explanation: "short but sourced" + "!".repeat(10) }))).toEqual([]);
  });

  it("flags an offline lead miss as a warning", () => {
    expect(offlineMiss(question())).toMatchObject({
      level: "warn",
      rule: "weak-grounding",
      message: "answer absent from cached lead; full article not checked (offline mode)",
    });
  });
});
