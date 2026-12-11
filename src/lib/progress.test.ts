import { beforeEach, describe, expect, it, vi } from "vitest";

import { readProgress } from "./progress";
import { EMPTY_PROGRESS, sanitizeProgress } from "./quiz/progress";

const KEY = "endless-ai:progress:v1";
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } });
});

/** What `readProgress` returns for a raw stored value, as a fresh page load would see it. */
function read(raw: string) {
  storage.set(KEY, raw);
  return readProgress();
}

describe("progress read from localStorage (#67)", () => {
  it("is the empty progress when nothing is stored", () => {
    expect(readProgress()).toEqual(EMPTY_PROGRESS);
  });

  it.each([
    ["invalid JSON", "{{ nope"],
    ["null", "null"],
    ["a number", "42"],
    ["a string", '"completed"'],
    ["an array", "[1,2,3]"],
  ])("resets %s to empty instead of throwing", (_name, raw) => {
    expect(read(raw)).toEqual(EMPTY_PROGRESS);
  });

  it("keeps every valid field", () => {
    const saved = {
      rating: 1337.5, answered: 12, correct: 9, streak: 4, streakTracked: true, lastPlayed: "2026-11-20",
      completed: ["con-1", "con-2"], recent: [{ id: "con-1", correct: true, at: 5 }],
    };
    expect(read(JSON.stringify(saved))).toEqual(saved);
  });

  it("drops a done list that is not a list, so the draw never spreads a string", () => {
    expect(read(JSON.stringify({ completed: "con-1" })).completed).toEqual([]);
    expect(read(JSON.stringify({ completed: { 0: "con-1" } })).completed).toEqual([]);
  });

  it("keeps only the string ids of a done list, once each", () => {
    const done = read(JSON.stringify({ completed: ["con-1", 7, null, "", {}, "con-1", "con-2"] })).completed;
    expect(done).toEqual(["con-1", "con-2"]);
  });

  it("falls back per field, so one bad value does not discard the rest", () => {
    const got = read(JSON.stringify({
      rating: "high", answered: -3, correct: 2.9, streak: "x", lastPlayed: 5, completed: ["con-1"],
    }));
    expect(got.rating).toBe(EMPTY_PROGRESS.rating);
    expect(got.answered).toBe(0);
    expect(got.correct).toBe(2);
    expect(got.streak).toBe(EMPTY_PROGRESS.streak);
    expect(got.lastPlayed).toBe("");
    expect(got.completed).toEqual(["con-1"]);
  });

  it("rebuilds the streak of a save from before it was tracked (#68)", () => {
    const ring = (...verdicts: boolean[]) =>
      verdicts.map((correct, i) => ({ id: `con-${i}`, correct, at: i }));
    // Older builds wrote the constant 1 and never moved it. Read as is, it
    // would show one right answer in a row forever; the ring says what is true.
    expect(read(JSON.stringify({ streak: 1, recent: ring(true, false, true, true, true) })).streak).toBe(3);
    expect(read(JSON.stringify({ streak: 1, recent: ring(true, true, false) })).streak).toBe(0);
    expect(read(JSON.stringify({ streak: 1, answered: 4 })).streak).toBe(0);
    // Once rebuilt, the save is marked and its streak is read as written.
    const migrated = read(JSON.stringify({ streak: 1, recent: ring(false) }));
    expect(migrated).toMatchObject({ streak: 0, streakTracked: true });
    expect(read(JSON.stringify({ ...migrated, streak: 7 })).streak).toBe(7);
  });

  it("reads a tracked streak as written, even past the ring (#68)", () => {
    // A server streak written at sign-in, or one longer than RECENT_CAP, is
    // not second-guessed from the ring.
    const recent = [{ id: "con-1", correct: false, at: 1 }];
    expect(read(JSON.stringify({ streak: 250, streakTracked: true, recent })).streak).toBe(250);
    expect(read(JSON.stringify({ streak: -2, streakTracked: true })).streak).toBe(0);
    expect(read(JSON.stringify({ streak: 3.7, streakTracked: true })).streak).toBe(3);
  });

  it("never lets a non-finite or absurd rating reach the Elo math", () => {
    expect(sanitizeProgress({ rating: Number.NaN }).rating).toBe(EMPTY_PROGRESS.rating);
    expect(sanitizeProgress({ rating: Infinity }).rating).toBe(EMPTY_PROGRESS.rating);
    expect(sanitizeProgress({ rating: -50 }).rating).toBe(0);
    expect(sanitizeProgress({ rating: 1e9 }).rating).toBe(10_000);
  });

  it("drops malformed recent entries and keeps the valid ones", () => {
    const recent = read(JSON.stringify({
      recent: [{ id: "a", correct: true, at: 1 }, { id: 5, correct: true }, null, { id: "b", correct: "yes" }, { id: "c", correct: false }],
    })).recent;
    expect(recent).toEqual([{ id: "a", correct: true, at: 1 }, { id: "c", correct: false, at: 0 }]);
  });
});
