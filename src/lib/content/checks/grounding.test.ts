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

  it("matches whole words, not pieces of longer ones", () => {
    const year = question({ answer: "2017", answerAliases: [] });
    expect(checkLead(year, { ok: true, intro: "It was published in 2017 by Google." })).toBeNull();
    expect(checkLead(year, { ok: true, intro: "It cost $120,170 and was model 20171." })).toBe("miss");
    const gpt = question({ answer: "GPT", answerAliases: [] });
    expect(checkLead(gpt, { ok: true, intro: "GPT-4 is a model. " + "x".repeat(10) })).not.toBe("miss");
    expect(checkLead(question({ answer: "Transformer", answerAliases: [] }), { ok: true, intro: "Many transformers exist." })).toBe("miss");
    expect(checkLead(question({ answer: "C++", answerAliases: [] }), { ok: true, intro: "Written in C++ and Rust." })).toBeNull();
  });

  it("flags a match on only a tiny form as weak, not as proof", () => {
    const hit = checkLead(question({ answer: "8", answerAliases: [] }), { ok: true, intro: "It has 8 cores." });
    expect(hit).toMatchObject({ level: "warn", rule: "weak-grounding" });
    expect((hit as { message: string }).message).toContain('"8"');
    // A longer alias that also matches is real evidence.
    expect(checkLead(question({ answer: "8", answerAliases: ["eight cores"] }), { ok: true, intro: "It has 8 cores, eight cores in all." })).toBeNull();
  });

  it("warns, not errors, when the lookup itself failed", () => {
    expect(checkLead(q, { ok: false, reason: "wikipedia api unreachable", transient: true })).toMatchObject({
      level: "warn",
      rule: "unchecked",
    });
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

  it("errors when the article has no text", async () => {
    const finding = await checkBody(q, vi.fn().mockResolvedValue(null));
    expect(finding).toMatchObject({ level: "error", rule: "ungrounded", message: 'the article "GPT-4" has no readable text' });
  });

  it("warns that it could not check when the fetch failed, so a flaky run is not read as bad content", async () => {
    const finding = await checkBody(q, vi.fn().mockResolvedValue(undefined));
    expect(finding).toMatchObject({ level: "warn", rule: "unchecked" });
    expect(finding.message).toContain('"GPT-4"');
  });

  it("matches the body by whole word too, and flags a tiny match as weak", async () => {
    expect(await checkBody(q, async () => "built by OpenAIs predecessor")).toMatchObject({ level: "error" });
    const tiny = question({ answer: "go", answerAliases: [] });
    expect((await checkBody(tiny, async () => "written in go")).message).toContain("too short");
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
