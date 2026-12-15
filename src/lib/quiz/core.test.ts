import { describe, expect, it } from "vitest";

import { EMPTY_PROGRESS, RECENT_CAP, type SavedProgress } from "./progress";
import { CATEGORY_KEYS, type CategoryKey } from "../questions/categories";
import type { Question } from "../questions/schema";
import { scoreAnswer } from "./elo";
import { matchWeight, weightedSample } from "./weighting";
import {
  applyAnswer,
  drawPage,
  drawPageOf,
  filterBank,
  firstQuestion,
  grade,
  hasDecodableAnswer,
  nextQuestion,
  presentOptions,
  presentationSeed,
  seededRandom,
} from "./core";

function question(overrides: Partial<Question> & { id: string }): Question {
  return {
    text: "A question with enough text to be real",
    options: ["alpha", "bravo", "charlie", "delta"],
    answer: "bravo",
    category: "history" as CategoryKey,
    tags: [],
    difficulty: 3,
    explanation: "An explanation with enough length to pass.",
    source: { kind: "none" },
    answerAliases: [],
    status: "published",
    addedAt: "2026-01-01",
    ...overrides,
  };
}

function bank(n = 40): Question[] {
  return Array.from({ length: n }, (_, i) =>
    question({
      id: `tst-${String(i).padStart(4, "0")}`,
      difficulty: (i % 5) + 1,
      category: CATEGORY_KEYS[i % 2]!,
    }),
  );
}

const ctx = (over: Partial<Parameters<typeof nextQuestion>[1]> = {}) => ({
  seen: new Set<string>(),
  categories: new Set<string>(),
  rating: 1000 as number | null,
  ...over,
});

describe("draw exclusion", () => {
  it("filterBank drops seen ids and keeps only the chosen categories", () => {
    const b = bank(10);
    const seen = new Set([b[0]!.id, b[1]!.id]);
    const all = filterBank(b, { seen, categories: new Set() });
    expect(all.map((q) => q.id)).toEqual(b.slice(2).map((q) => q.id));
    const one = filterBank(b, { seen, categories: new Set([CATEGORY_KEYS[0]!]) });
    expect(one.length).toBeGreaterThan(0);
    expect(one.every((q) => q.category === CATEGORY_KEYS[0] && !seen.has(q.id))).toBe(true);
  });

  it("nextQuestion never returns a seen id, across a whole run", () => {
    const b = bank(20);
    const seen = new Set<string>();
    const random = seededRandom(1);
    for (let i = 0; i < 20; i++) {
      const q = nextQuestion(b, ctx({ seen }), random);
      expect(q).not.toBeNull();
      expect(seen.has(q!.id)).toBe(false);
      seen.add(q!.id);
    }
    expect(nextQuestion(b, ctx({ seen }), random)).toBeNull();
  });

  it("nextQuestion honours the category filter, and empty means the whole bank", () => {
    const b = bank();
    const cat = CATEGORY_KEYS[1]!;
    for (let s = 0; s < 20; s++) {
      const q = nextQuestion(b, ctx({ categories: new Set([cat]) }), seededRandom(s));
      expect(q?.category).toBe(cat);
    }
    const seen = new Set(b.filter((q) => q.category === cat).map((q) => q.id));
    const none = nextQuestion(b, ctx({ seen, categories: new Set([cat]) }), seededRandom(1));
    expect(none).toBeNull();
    expect(nextQuestion(b, ctx({ seen }), seededRandom(1))).not.toBeNull();
  });

  it("drawPage excludes seen ids, honours the filter and never repeats within a page", () => {
    const b = bank();
    const seen = new Set(b.slice(0, 10).map((q) => q.id));
    const page = drawPage(b, ctx({ seen }), 20, seededRandom(2));
    expect(page).toHaveLength(20);
    expect(new Set(page.map((q) => q.id)).size).toBe(20);
    expect(page.some((q) => seen.has(q.id))).toBe(false);

    const cat = CATEGORY_KEYS[0]!;
    const filtered = drawPage(b, ctx({ categories: new Set([cat]) }), 50, seededRandom(2));
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((q) => q.category === cat)).toBe(true);
  });

  it("drawPage returns nothing when the bank is spent", () => {
    const b = bank(5);
    const seen = new Set(b.map((q) => q.id));
    expect(drawPage(b, ctx({ seen }), 20, seededRandom(1))).toEqual([]);
  });

  it("drawPage Elo-matches: a high rating pulls harder questions than a low one", () => {
    const b = bank(100);
    const mean = (rating: number) => {
      const page = drawPage(b, ctx({ rating }), 30, seededRandom(5));
      return page.reduce((sum, q) => sum + q.difficulty, 0) / page.length;
    };
    expect(mean(2000)).toBeGreaterThan(mean(700));
  });

  it("drawPage with a null rating is uniform enough to reach every difficulty", () => {
    const page = drawPage(bank(100), ctx({ rating: null }), 60, seededRandom(9));
    expect(new Set(page.map((q) => q.difficulty)).size).toBe(5);
  });

  it("drawPageOf works on rows keyed by something other than id (Convex)", () => {
    const rows = bank(10).map(({ id, ...rest }) => ({ questionId: id, ...rest }));
    const seen = new Set([rows[0]!.questionId]);
    const page = drawPageOf(rows, (r) => r.questionId, ctx({ seen }), 20, seededRandom(1));
    expect(page).toHaveLength(9);
    expect(page.some((r) => r.questionId === rows[0]!.questionId)).toBe(false);
  });

  it("is deterministic for a given random source", () => {
    const b = bank();
    const ids = (seed: number) =>
      drawPage(b, ctx(), 10, seededRandom(seed)).map((q) => q.id);
    expect(ids(7)).toEqual(ids(7));
    expect(ids(7)).not.toEqual(ids(8));
  });

  it("firstQuestion is a uniform pick and null on an empty bank", () => {
    expect(firstQuestion([], seededRandom(1))).toBeNull();
    const b = bank(5);
    const picked = new Set(
      Array.from({ length: 60 }, (_, s) => firstQuestion(b, seededRandom(s))!.id),
    );
    expect(picked.size).toBeGreaterThan(1);
  });
});

describe("grade", () => {
  const q = question({ id: "tst-0001" });

  it("is correct only for the exact answer", () => {
    expect(grade(q, "bravo")).toEqual({ correct: true, answer: "bravo" });
    expect(grade(q, "alpha")).toEqual({ correct: false, answer: "bravo" });
    expect(grade(q, "Bravo").correct).toBe(false);
  });

  it("is unaffected by where the answer sits in the options", () => {
    for (let seed = 0; seed < 25; seed++) {
      const shown = presentOptions(q, seed).options;
      for (const option of shown) {
        expect(grade(q, option).correct).toBe(option === "bravo");
      }
    }
  });
});

describe("presentationSeed", () => {
  it("is a 32-bit unsigned integer drawn from the injected random", () => {
    expect(presentationSeed(() => 0)).toBe(0);
    expect(presentationSeed(() => 0.999999999)).toBeLessThan(2 ** 32);
    expect(Number.isInteger(presentationSeed(seededRandom(3)))).toBe(true);
    expect(presentationSeed(seededRandom(3))).toBe(presentationSeed(seededRandom(3)));
  });
});

describe("presentOptions", () => {
  const q = question({ id: "tst-0001" });

  it("is deterministic for a seed", () => {
    expect(presentOptions(q, 42)).toEqual(presentOptions(q, 42));
  });

  it("keeps the same options, tracks the answer's position and does not mutate", () => {
    const before = [...q.options];
    for (let seed = 0; seed < 50; seed++) {
      const { options, answerIndex } = presentOptions(q, seed);
      expect([...options].sort()).toEqual([...before].sort());
      expect(options[answerIndex]).toBe(q.answer);
    }
    expect(q.options).toEqual(before);
  });

  it("varies with the seed, so each presentation can differ", () => {
    const orders = new Set(
      Array.from({ length: 50 }, (_, s) => presentOptions(q, s).options.join("|")),
    );
    expect(orders.size).toBeGreaterThan(5);
    const slots = new Set(
      Array.from({ length: 50 }, (_, s) => presentOptions(q, s).answerIndex),
    );
    expect(slots.size).toBe(4);
  });

  it("puts the answer in each slot 25% ± 2% of the time over 10,000 presentations (#54)", () => {
    const seeds = seededRandom(54);
    const slots = [0, 0, 0, 0];
    const N = 10_000;
    for (let i = 0; i < N; i++) {
      slots[presentOptions(q, presentationSeed(seeds)).answerIndex]!++;
    }
    const shares = slots.map((n) => n / N);
    for (const share of shares) {
      expect(share).toBeGreaterThanOrEqual(0.23);
      expect(share).toBeLessThanOrEqual(0.27);
    }
  });

  it("gives every ordering of the four options a turn, not just a rotation", () => {
    const seeds = seededRandom(7);
    const orders = new Set(
      Array.from({ length: 2000 }, () => presentOptions(q, presentationSeed(seeds)).options.join("|")),
    );
    expect(orders.size).toBe(24);
  });

  it("reports -1 when the answer is not among the options", () => {
    expect(presentOptions({ options: ["a", "b"], answer: "z" }, 1).answerIndex).toBe(-1);
  });
});

describe("applyAnswer", () => {
  const NOW = Date.UTC(2026, 10, 12, 15, 30);
  const q = { id: "tst-0001", difficulty: 3 };
  const base: SavedProgress = { ...EMPTY_PROGRESS, streak: 4 };

  it("moves the rating by exactly the Elo formula", () => {
    const right = applyAnswer(base, { question: q, correct: true, now: NOW });
    const wrong = applyAnswer(base, { question: q, correct: false, now: NOW });
    expect(right.rating).toBe(scoreAnswer(1000, 3, true, 0).rating);
    expect(wrong.rating).toBe(scoreAnswer(1000, 3, false, 0).rating);
    expect(right.rating).toBeGreaterThan(1000);
    expect(wrong.rating).toBeLessThan(1000);
  });

  it("counts the answer, records it and stamps the day from the injected clock", () => {
    const next = applyAnswer(base, { question: q, correct: true, now: NOW });
    expect(next.answered).toBe(1);
    expect(next.correct).toBe(1);
    expect(next.completed).toEqual(["tst-0001"]);
    expect(next.recent).toEqual([{ id: "tst-0001", correct: true, at: NOW }]);
    expect(next.lastPlayed).toBe("2026-11-12");
  });

  it("a miss counts but is not completed", () => {
    const next = applyAnswer(base, { question: q, correct: false, now: NOW });
    expect(next.answered).toBe(1);
    expect(next.correct).toBe(0);
    expect(next.completed).toEqual([]);
    expect(next.recent[0]).toEqual({ id: "tst-0001", correct: false, at: NOW });
  });

  it("a right answer extends the streak (#68)", () => {
    expect(applyAnswer(base, { question: q, correct: true, now: NOW }).streak).toBe(5);
  });

  it("a miss resets the streak to zero (#68)", () => {
    expect(applyAnswer(base, { question: q, correct: false, now: NOW }).streak).toBe(0);
  });

  it("counts a guest streak from a fresh save: up, reset, up again (#68)", () => {
    const run = [true, true, true, false, true, true];
    const streaks: number[] = [];
    let progress = EMPTY_PROGRESS;
    run.forEach((correct, i) => {
      progress = applyAnswer(progress, { question: { id: `tst-${i}`, difficulty: 3 }, correct, now: NOW });
      streaks.push(progress.streak);
    });
    expect(EMPTY_PROGRESS.streak).toBe(0);
    expect(streaks).toEqual([1, 2, 3, 0, 1, 2]);
  });

  it("does not list a question twice in the done list", () => {
    const once = applyAnswer(base, { question: q, correct: true, now: NOW });
    const twice = applyAnswer(once, { question: q, correct: true, now: NOW + 1 });
    expect(twice.completed).toEqual(["tst-0001"]);
    expect(twice.correct).toBe(2);
  });

  it("caps the recent ring at RECENT_CAP, newest last", () => {
    let p = base;
    for (let i = 0; i < RECENT_CAP + 5; i++) {
      p = applyAnswer(p, { question: { id: `tst-${i}`, difficulty: 2 }, correct: i % 2 === 0, now: NOW + i });
    }
    expect(p.recent).toHaveLength(RECENT_CAP);
    expect(p.recent.at(-1)!.id).toBe(`tst-${RECENT_CAP + 4}`);
    expect(p.recent[0]!.id).toBe("tst-5");
  });

  it("does not mutate its input", () => {
    const frozen = Object.freeze({ ...base, completed: Object.freeze([]) as unknown as string[], recent: Object.freeze([]) as unknown as SavedProgress["recent"] });
    expect(() => applyAnswer(frozen, { question: q, correct: true, now: NOW })).not.toThrow();
    expect(frozen.answered).toBe(0);
  });
});

describe("hasDecodableAnswer and the draws (#194)", () => {
  const stray = question({ id: "tst-9999", answer: "" });
  const mismatched = question({ id: "tst-9998", answer: "not an option" });
  const mixed = [...bank(10), stray, mismatched];

  it("is true only when the answer is one of the options", () => {
    expect(hasDecodableAnswer(question({ id: "tst-0001" }))).toBe(true);
    expect(hasDecodableAnswer(stray)).toBe(false);
    expect(hasDecodableAnswer(mismatched)).toBe(false);
  });

  it("nextQuestion, firstQuestion and drawPage never return an ungradable question", () => {
    for (let seed = 1; seed <= 100; seed++) {
      const random = seededRandom(seed);
      expect(hasDecodableAnswer(nextQuestion(mixed, ctx(), random)!)).toBe(true);
      expect(hasDecodableAnswer(firstQuestion(mixed, random)!)).toBe(true);
      const page = drawPage(mixed, ctx(), 12, random);
      expect(page).toHaveLength(10);
      expect(page.every(hasDecodableAnswer)).toBe(true);
    }
  });

  it("returns null and an empty page when only ungradable questions are left", () => {
    expect(nextQuestion([stray, mismatched], ctx(), Math.random)).toBeNull();
    expect(drawPage([stray, mismatched], ctx(), 5, Math.random)).toEqual([]);
  });

  it("nextQuestion on a clean bank picks exactly what the pre-#194 algorithm picked", () => {
    // The algorithm as it was before the guard: one filter, one draw.
    const before = (b: readonly Question[], c: ReturnType<typeof ctx>, random: () => number) => {
      const pool = filterBank(b, c);
      if (pool.length === 0) return null;
      if (c.rating === null || random() < 0.15) return pool[Math.floor(random() * pool.length)] ?? null;
      return weightedSample(pool, pool.map((q) => matchWeight(q.difficulty, c.rating!)), 1, random)[0] ?? null;
    };
    const clean = bank(40);
    for (let seed = 1; seed <= 100; seed++) {
      const c = ctx({ rating: seed % 3 === 0 ? null : 800 + seed * 5, seen: new Set(["tst-0003", "tst-0010"]) });
      expect(nextQuestion(clean, c, seededRandom(seed))?.id).toBe(before(clean, c, seededRandom(seed))?.id);
    }
  });

  it("a clean bank draws exactly as before: same picks for the same seed", () => {
    // The guard adds no `random` calls when nothing is skipped.
    const clean = bank(40);
    const a = drawPage(clean, ctx(), 10, seededRandom(7)).map((q) => q.id);
    const b = drawPageOf(clean, (q) => q.id, ctx(), 10, seededRandom(7)).map((q) => q.id);
    expect(a).toEqual(b);
  });
});
