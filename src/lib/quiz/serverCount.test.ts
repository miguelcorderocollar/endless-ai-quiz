import { describe, expect, it } from "vitest";

import type { Question } from "../questions/schema";
import { applyAnswer } from "./core";
import {
  EMPTY_PROGRESS,
  sanitizeProgress,
  scoringCount,
  serverCountOf,
} from "./progress";

const question = { id: "mod-0001", difficulty: 3 } as Question;

describe("serverAnswered (#215)", () => {
  it("web progress without it comes back from applyAnswer without it", () => {
    const next = applyAnswer(EMPTY_PROGRESS, { question, correct: true, now: 0 });
    expect("serverAnswered" in next).toBe(false);
    expect(next.answered).toBe(1);
  });

  it("applyAnswer scores with and advances the server count when present", () => {
    const signedIn = { ...EMPTY_PROGRESS, answered: 50, serverAnswered: 0 };
    const next = applyAnswer(signedIn, { question, correct: true, now: 0 });
    expect(next.serverAnswered).toBe(1);
    expect(next.answered).toBe(51);
    // Same rating as a brand-new guest's first answer: K comes from the count 0.
    expect(next.rating).toBe(applyAnswer(EMPTY_PROGRESS, { question, correct: true, now: 0 }).rating);
    expect(scoringCount(signedIn)).toBe(0);
    expect(scoringCount({ answered: 5 })).toBe(5);
  });

  it("sanitizeProgress drops a bad value and keeps a good one", () => {
    for (const bad of ["3", -2, Number.NaN, null, {}]) {
      expect("serverAnswered" in sanitizeProgress({ serverAnswered: bad })).toBe(false);
    }
    expect(sanitizeProgress({ serverAnswered: 4.7 }).serverAnswered).toBe(4);
  });

  it("serverCountOf follows the server's rule, including the legacy seeded row", () => {
    expect(serverCountOf({ answered: 30, serverAnswered: 4, seeded: true })).toBe(4);
    expect(serverCountOf({ answered: 30, seeded: true })).toBe(0);
    expect(serverCountOf({ answered: 30 })).toBe(30);
    expect(serverCountOf({ answered: 30, seeded: false })).toBe(30);
  });
});
