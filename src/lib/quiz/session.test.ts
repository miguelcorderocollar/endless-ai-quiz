import { describe, expect, it } from "vitest";

import type { CategoryKey } from "../questions/categories";
import type { Question } from "../questions/schema";
import { applyAnswer, nextQuestion, presentationSeed, seededRandom } from "./core";
import { EMPTY_PROGRESS } from "./progress";
import {
  filterKey,
  pickedCorrect,
  progressAfter,
  restore,
  sessionReducer,
  start,
  type SavedSession,
  type SessionAction,
  type SessionState,
} from "./session";

function question(id: string, over: Partial<Question> = {}): Question {
  return {
    id,
    text: `Question ${id}?`,
    options: ["alpha", "bravo", "charlie", "delta"],
    answer: "bravo",
    category: "history" as CategoryKey,
    tags: [],
    difficulty: 3,
    explanation: "Because.",
    source: { kind: "none" },
    answerAliases: [],
    status: "published",
    addedAt: "2026-01-01",
    ...over,
  };
}

const BANK = [question("hst-1"), question("hst-2"), question("hst-3")];
const ALL = new Set<string>();
const next = (
  random = seededRandom(1),
  bank: readonly Question[] = BANK,
): Extract<SessionAction, { type: "next" }> => ({
  type: "next",
  bank,
  categories: ALL,
  rating: null,
  random,
});
const run = (state: SessionState, ...actions: SessionAction[]) =>
  actions.reduce(sessionReducer, state);

describe("filterKey", () => {
  it("names a filter the same whatever order it was picked in", () => {
    expect(filterKey(["science", "history"])).toBe(filterKey(new Set(["history", "science"])));
    expect(filterKey([])).toBe("");
  });
});

describe("start", () => {
  it("opens unanswered on the question, which counts as seen", () => {
    const state = start(BANK[0]!, 42);
    expect(state).toEqual({
      current: BANK[0],
      seen: new Set(["hst-1"]),
      phase: "question",
      picked: null,
      exhausted: false,
      seed: 42,
    });
    expect(sessionReducer(run(state, { type: "answer", option: "alpha" }), {
      type: "start", question: BANK[1]!, seed: 7,
    })).toEqual(start(BANK[1]!, 7));
  });
});

describe("answer", () => {
  it("reveals a right pick and scores it", () => {
    const state = start(BANK[0]!, 1);
    const after = run(state, { type: "answer", option: "bravo" });
    expect(after).toMatchObject({ phase: "revealed", picked: "bravo" });
    expect(pickedCorrect(after)).toBe(true);
    expect(progressAfter(state, "bravo", EMPTY_PROGRESS, 1000)).toEqual(
      applyAnswer(EMPTY_PROGRESS, { question: BANK[0]!, correct: true, now: 1000 }),
    );
  });

  it("reveals a wrong pick and scores it as wrong", () => {
    const state = start(BANK[0]!, 1);
    const after = run(state, { type: "answer", option: "delta" });
    expect(after).toMatchObject({ phase: "revealed", picked: "delta" });
    expect(pickedCorrect(after)).toBe(false);
    const progress = progressAfter(state, "delta", EMPTY_PROGRESS, 1000)!;
    expect(progress.answered).toBe(1);
    expect(progress.correct).toBe(0);
    expect(progress.completed).toEqual([]);
  });

  it("takes one pick per question: a second one, or a non-option, changes nothing", () => {
    const state = start(BANK[0]!, 1);
    expect(pickedCorrect(state)).toBe(false);
    const revealed = run(state, { type: "answer", option: "delta" });
    expect(run(revealed, { type: "answer", option: "bravo" })).toBe(revealed);
    expect(progressAfter(revealed, "bravo", EMPTY_PROGRESS, 1)).toBeNull();
    expect(run(state, { type: "answer", option: "not an option" })).toBe(state);
    expect(progressAfter(state, "not an option", EMPTY_PROGRESS, 1)).toBeNull();
  });
});

describe("next", () => {
  it("draws an unseen question through the core draw, then a fresh seed from the same random", () => {
    const state = run(start(BANK[0]!, 1), { type: "answer", option: "bravo" });
    const after = sessionReducer(state, next(seededRandom(5)));
    // Same calls, same order: the draw first, then the presentation seed.
    const random = seededRandom(5);
    const expected = nextQuestion(BANK, { seen: state.seen, categories: ALL, rating: null }, random)!;
    expect(after).toEqual({
      current: expected,
      seen: new Set(["hst-1", expected.id]),
      phase: "question",
      picked: null,
      exhausted: false,
      seed: presentationSeed(random),
    });
  });

  it("passes the rating and the filter to the draw", () => {
    const science = question("sci-1", { category: "science" as CategoryKey });
    const state = start(BANK[0]!, 1);
    const after = sessionReducer(state, {
      type: "next", bank: [...BANK, science], categories: new Set(["science"]), rating: 1400,
      random: seededRandom(3),
    });
    expect(after.current).toBe(science);
  });

  it("never repeats a question and is exhausted once the bank is spent", () => {
    let state = start(BANK[0]!, 1);
    const shown = [state.current.id];
    for (let i = 0; i < BANK.length - 1; i++) {
      state = run(state, { type: "answer", option: "bravo" }, next(seededRandom(i)));
      shown.push(state.current.id);
    }
    expect([...shown].sort()).toEqual(["hst-1", "hst-2", "hst-3"]);
    const last = run(state, { type: "answer", option: "bravo" });
    const done = sessionReducer(last, next());
    // The last question stays as it was; only the run is marked complete.
    expect(done).toEqual({ ...last, exhausted: true });
    // Next again on a complete run is a no-op.
    expect(sessionReducer(done, next())).toBe(done);
  });

  it("is exhausted at once when the filter leaves nothing unseen", () => {
    const state = start(BANK[0]!, 1);
    const after = sessionReducer(state, { ...next(), categories: new Set(["science"]) });
    expect(after.exhausted).toBe(true);
    expect(after.current).toBe(BANK[0]);
  });
});

describe("restore", () => {
  const initial = BANK[0]!;
  const seedOf = (id: string) => (id === "hst-2" ? 22 : 11);
  const ctx = { categories: ALL, initial, seedOf };
  const saved = (over: Partial<SessionState> = {}, key = ""): SavedSession => ({
    filterKey: key,
    state: {
      current: question("hst-2"), seen: new Set(["hst-1", "hst-2"]), phase: "revealed",
      picked: "alpha", exhausted: false, seed: 999, ...over,
    },
  });

  it("starts fresh on `initial` with nothing saved", () => {
    expect(restore(null, BANK, "", ctx)).toEqual(start(initial, 11));
  });

  it("resumes a revealed screen on the bank's copy of its question, with its seed", () => {
    const state = restore(saved(), BANK, "", ctx);
    expect(state).toEqual({
      current: BANK[1], seen: new Set(["hst-1", "hst-2"]), phase: "revealed",
      picked: "alpha", exhausted: false, seed: 22,
    });
    expect(state.current).toBe(BANK[1]);
  });

  it("resumes an unanswered screen and a complete run", () => {
    expect(restore(saved({ phase: "question", picked: null }), BANK, "", ctx)).toMatchObject({
      phase: "question", picked: null,
    });
    expect(restore(saved({ exhausted: true }), BANK, "", ctx).exhausted).toBe(true);
  });

  it("adds the resumed question to `seen` even when the saved list lacks it", () => {
    expect(restore(saved({ seen: new Set() }), BANK, "", ctx).seen).toEqual(new Set(["hst-2"]));
  });

  it("starts fresh when the filter changed", () => {
    expect(restore(saved({}, "science"), BANK, "", ctx)).toEqual(start(initial, 11));
    expect(restore(saved({}, ""), BANK, "history", { ...ctx, categories: new Set(["history"]) }))
      .toEqual(start(initial, 11));
  });

  it("starts fresh when its question is missing from the bank or outside the filter", () => {
    expect(restore(saved({ current: question("hst-gone") }), BANK, "", ctx))
      .toEqual(start(initial, 11));
    expect(
      restore(saved({}, "science"), BANK, "science", { ...ctx, categories: new Set(["science"]) }),
    ).toEqual(start(initial, 11));
  });

  it("brings back a stale pick unanswered instead of with a wrong verdict", () => {
    const state = restore(saved({ picked: "an option since reworded" }), BANK, "", ctx);
    expect(state).toMatchObject({ phase: "question", picked: null, current: BANK[1] });
  });

  it("is what the reducer installs on `restore`", () => {
    const resumed = restore(saved(), BANK, "", ctx);
    expect(sessionReducer(start(initial, 1), { type: "restore", state: resumed })).toBe(resumed);
  });
});
