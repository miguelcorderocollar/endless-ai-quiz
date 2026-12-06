import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Question } from "../questions/schema";
import {
  clearQuizCaches, purgeLegacyDrawCaches, readCountsCache, readListCache,
  validCounts, validQuestions, writeCountsCache, writeListCache,
} from "./bankCache";

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() { return storage.size; },
  } });
});

const good: Question = {
  id: "con-0001", text: "Which is a question?", options: ["a", "b", "c", "d"], answer: "a",
  explanation: "An explanation that is long enough to pass the schema.",
  source: { kind: "none" }, category: "concepts", difficulty: 3, tags: [],
  answerAliases: [], status: "published", addedAt: "2026-01-01",
};

describe("cached lists are validated on read (#67)", () => {
  it("round-trips a valid list", () => {
    writeListCache([good]);
    expect(readListCache()).toEqual([good]);
  });

  it("drops rows written by an older schema and keeps the rest", () => {
    storage.set("endless-ai:bank-list:v1", JSON.stringify({
      questions: [good, { id: "old-1", text: "no options" }, { ...good, id: "con-0002", options: ["only one"] }, null, 7],
    }));
    expect(readListCache()).toEqual([good]);
  });

  it("is a miss, not a crash, when the cache is not a list of questions", () => {
    for (const raw of ["{{ nope", "null", "42", '{"questions":"x"}', '{"questions":[1,2]}', '{"questions":{}}']) {
      storage.set("endless-ai:bank-list:v1", raw);
      expect(readListCache()).toBeNull();
    }
  });

  it("validQuestions needs at least one valid row", () => {
    expect(validQuestions([])).toBeNull();
    expect(validQuestions([{ id: 1 }])).toBeNull();
    expect(validQuestions(undefined)).toBeNull();
  });
});

describe("cached category counts are validated on read (#67)", () => {
  it("round-trips valid counts", () => {
    writeCountsCache([{ category: "history", count: 12 }]);
    expect(readCountsCache()).toEqual([{ category: "history", count: 12 }]);
  });

  it("drops unknown categories and unusable counts", () => {
    storage.set("endless-ai:counts:v1", JSON.stringify({
      counts: [
        { category: "history", count: 3 }, { category: "tech", count: 9 },
        { category: "labs", count: "many" }, { category: "labs", count: -1 }, { category: "labs", count: 1.5 },
        null, "x",
      ],
    }));
    expect(readCountsCache()).toEqual([{ category: "history", count: 3 }]);
  });

  it("is a miss when nothing valid is left", () => {
    expect(validCounts([{ category: "tech", count: 1 }])).toBeNull();
    storage.set("endless-ai:counts:v1", "{{");
    expect(readCountsCache()).toBeNull();
  });
});

describe("the retired draw cache", () => {
  it("is removed, for every filter, and nothing else is touched", () => {
    storage.set("endless-ai:draw-cache:v1:all", "{}");
    storage.set("endless-ai:draw-cache:v1:history,labs", "{{ corrupt");
    storage.set("endless-ai:progress:v1", "{}");
    storage.set("endless-ai:bank-list:v1", "{}");
    purgeLegacyDrawCaches();
    expect([...storage.keys()].sort()).toEqual(["endless-ai:bank-list:v1", "endless-ai:progress:v1"]);
  });

  it("is also cleared with the other caches on sign-out", () => {
    storage.set("endless-ai:draw-cache:v1:all", "{}");
    clearQuizCaches();
    expect(storage.size).toBe(0);
  });
});
