import { describe, expect, it } from "vitest";

import {
  QUESTION_ATTEMPTS_FLOOR, QUESTION_K, authoredQuestionRating, kFactor, questionKFactor, scoreAnswer, scoreQuestion,
} from "./elo";

/** Plays `n` answers against one question, every player at `player`, every answer `correct`. */
function drift(start: number, player: number, correct: boolean, n: number, from = 0) {
  let rating = start;
  const path: number[] = [];
  for (let i = 0; i < n; i++) {
    rating = scoreQuestion(rating, player, correct, from + i).rating;
    path.push(rating);
  }
  return path;
}

describe("question rating (#33)", () => {
  it("maps authored difficulty d1..d5 to 900..1900", () => {
    expect([1, 2, 3, 4, 5].map(authoredQuestionRating)).toEqual([900, 1150, 1400, 1650, 1900]);
  });

  it("clamps and rounds an out-of-range difficulty instead of extrapolating", () => {
    expect(authoredQuestionRating(0)).toBe(900);
    expect(authoredQuestionRating(9)).toBe(1900);
    expect(authoredQuestionRating(2.6)).toBe(1400);
    expect(authoredQuestionRating(Number.NaN)).toBe(1400);
  });

  it("drifts a question everyone gets right down", () => {
    const path = drift(1400, 1400, true, 200, QUESTION_ATTEMPTS_FLOOR);
    expect(path[0]).toBeLessThan(1400);
    for (let i = 1; i < path.length; i++) expect(path[i]).toBeLessThan(path[i - 1]!);
  });

  it("drifts a question everyone misses up", () => {
    const path = drift(1400, 1400, false, 200, QUESTION_ATTEMPTS_FLOOR);
    expect(path[0]).toBeGreaterThan(1400);
    for (let i = 1; i < path.length; i++) expect(path[i]).toBeGreaterThan(path[i - 1]!);
  });

  it("is the mirror of the player's update at the same K", () => {
    const player = scoreAnswer(1300, 3, true);
    const question = scoreQuestion(1400, 1300, true, Number.POSITIVE_INFINITY);
    expect(question.expected).toBeCloseTo(1 / (1 + 10 ** ((1400 - 1300) / 400)), 10);
    expect(Math.sign(question.delta)).toBe(-Math.sign(player.delta));
    // A right answer to an even match moves the question by half its K.
    expect(scoreQuestion(1300, 1300, true).delta).toBeCloseTo(-QUESTION_K / 2, 10);
    expect(scoreQuestion(1300, 1300, false).delta).toBeCloseTo(QUESTION_K / 2, 10);
  });

  it("moves less when the outcome was expected", () => {
    const upset = scoreQuestion(1000, 1800, false); // a strong player misses an easy question
    const routine = scoreQuestion(1000, 1800, true);
    expect(Math.abs(upset.delta)).toBeGreaterThan(Math.abs(routine.delta) * 10);
  });

  it("bounds the speed: one answer never moves a question by more than K", () => {
    for (const attempts of [0, 5, 29, 30, 1000]) {
      const cap = questionKFactor(attempts);
      expect(cap).toBeLessThanOrEqual(QUESTION_K);
      for (const [q, p] of [[900, 1900], [1900, 900], [1400, 1400], [0, 3000]] as const) {
        for (const correct of [true, false]) {
          expect(Math.abs(scoreQuestion(q, p, correct, attempts).delta)).toBeLessThanOrEqual(cap + 1e-9);
        }
      }
    }
  });

  it("uses a smaller K than a player's, once settled", () => {
    expect(QUESTION_K).toBeLessThan(kFactor(Number.POSITIVE_INFINITY));
  });

  it("holds the authored prior against the first answers (the attempts floor)", () => {
    const early = drift(1400, 1400, true, QUESTION_ATTEMPTS_FLOOR);
    const settled = drift(1400, 1400, true, QUESTION_ATTEMPTS_FLOOR, QUESTION_ATTEMPTS_FLOOR);
    // The first answer is worth 1/30 of a settled one; the ramp is monotone and ends at full K.
    expect(1400 - early[0]!).toBeCloseTo(((1 / QUESTION_ATTEMPTS_FLOOR) * QUESTION_K) / 2, 10);
    expect(questionKFactor(QUESTION_ATTEMPTS_FLOOR - 1)).toBe(QUESTION_K);
    expect(questionKFactor(0)).toBeLessThan(questionKFactor(10));
    expect(questionKFactor(10)).toBeLessThan(questionKFactor(QUESTION_ATTEMPTS_FLOOR - 1));
    // Thirty one-sided answers move the rating less than 30 settled ones.
    expect(1400 - early.at(-1)!).toBeLessThan(1400 - settled.at(-1)!);
  });

  it("settles where the question matches the players who answer it", () => {
    // Players rated 1300 get a question whose true rating is 1300 right half the
    // time. Authored 300 too high, it sinks toward 1300 and stays near it.
    let rating = 1600;
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const truth = 1300;
    for (let i = 0; i < 4000; i++) {
      const player = 1300;
      const correct = rand() < 1 / (1 + 10 ** ((truth - player) / 400));
      rating = scoreQuestion(rating, player, correct, i).rating;
    }
    expect(Math.abs(rating - truth)).toBeLessThan(60);
  });

  it("never drops below zero, and treats a bad attempts count as settled", () => {
    expect(scoreQuestion(0, 3000, true).rating).toBe(0);
    expect(questionKFactor(Number.NaN)).toBe(QUESTION_K);
    expect(questionKFactor(-1)).toBe(QUESTION_K);
  });
});
