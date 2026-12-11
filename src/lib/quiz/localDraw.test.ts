import { describe, expect, it } from "vitest";

import type { Question } from "../questions/schema";
import { drawPage, nextQuestion, seededRandom } from "./core";
import { bankHasQuestions, playableBank, restLeftOutside } from "./localDraw";

function q(id: string, category: Question["category"] = "concepts"): Question {
  return {
    id, text: `${id}?`, options: ["a", "b", "c", "d"], answer: "a", explanation: "x",
    source: { kind: "none" }, category, difficulty: 1000, tags: [], answerAliases: [],
    status: "published", addedAt: "2026-01-01",
  };
}
const bank = [q("a"), q("b"), q("c", "history"), q("d", "history"), q("e")];
const ids = (questions: Question[]) => questions.map((x) => x.id);
const none = new Set<string>();

describe("playableBank (#67)", () => {
  it("is the whole bank for a player with no history", () => {
    expect(ids(playableBank(bank, { done: [], categories: none }))).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("leaves out everything on the done list", () => {
    expect(ids(playableBank(bank, { done: ["a", "d"], categories: none }))).toEqual(["b", "c", "e"]);
  });

  it("applies the category filter to what remains", () => {
    expect(ids(playableBank(bank, { done: ["c"], categories: new Set(["history"]) }))).toEqual(["d"]);
  });

  it("is empty, not relaxed, when everything is done", () => {
    expect(playableBank(bank, { done: bank.map((x) => x.id), categories: none })).toEqual([]);
  });

  it("ignores done ids the bank no longer holds", () => {
    expect(ids(playableBank(bank, { done: ["gone", "a"], categories: none }))).toEqual(["b", "c", "d", "e"]);
  });

  it("keeps the question on screen in play even when it has just been completed", () => {
    expect(ids(playableBank(bank, { done: ["a", "b"], categories: none, keepId: "a" }))).toEqual(["a", "c", "d", "e"]);
  });

  it("does not mutate its inputs", () => {
    const done = new Set(["a"]);
    playableBank(bank, { done, categories: none, keepId: "a" });
    expect([...done]).toEqual(["a"]);
  });

  it("never draws a done question through the core, online page or next card (a guest over 30 draws)", () => {
    const big = Array.from({ length: 60 }, (_, i) => q(`con-${i}`));
    const done = new Set(big.slice(0, 30).map((x) => x.id));
    const random = seededRandom(7);
    const pool = playableBank(big, { done, categories: none });
    const shown = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const next = nextQuestion(pool, { seen: shown, categories: none, rating: 1000 }, random);
      expect(next).not.toBeNull();
      expect(done.has(next!.id)).toBe(false);
      shown.add(next!.id);
    }
    // 30 distinct questions, and now the pool is spent.
    expect(shown.size).toBe(30);
    expect(nextQuestion(pool, { seen: shown, categories: none, rating: 1000 }, random)).toBeNull();
    for (const page of [drawPage(pool, { seen: none, categories: none, rating: 1000 }, 20, random)]) {
      expect(page.every((x) => !done.has(x.id))).toBe(true);
    }
  });
});

describe("bankHasQuestions (#67)", () => {
  it("is true when the filter matches questions, whether or not they are done", () => {
    expect(bankHasQuestions(bank, none)).toBe(true);
    expect(bankHasQuestions(bank, new Set(["history"]))).toBe(true);
  });

  it("is false when the filter matches no question, so an empty category is told apart from a finished one", () => {
    expect(bankHasQuestions(bank, new Set(["labs"]))).toBe(false);
    expect(bankHasQuestions([], none)).toBe(false);
  });
});

describe("restLeftOutside (#68)", () => {
  const history = new Set(["history"]);

  it("is true when the filter is done but other categories still have questions", () => {
    expect(restLeftOutside(bank, history, ["c", "d"])).toBe(true);
  });

  it("is false when everything outside the filter is done as well", () => {
    expect(restLeftOutside(bank, history, ["a", "b", "c", "d", "e"])).toBe(false);
  });

  it("is false without a filter: there is no outside", () => {
    expect(restLeftOutside(bank, none, [])).toBe(false);
  });
});
