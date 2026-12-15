import { describe, expect, it } from "vitest";

import { difficultyRating, displayRating, kFactor, scoreAnswer, tierFor } from "./elo";

describe("elo", () => {
  it("maps difficulty to the documented question ratings", () => {
    expect([1, 2, 3, 4, 5].map(difficultyRating)).toEqual([800, 1000, 1200, 1400, 1600]);
  });

  it("rewards hard wins more than easy wins", () => {
    const easy = scoreAnswer(1000, 1, true);
    const hard = scoreAnswer(1000, 5, true);
    expect(hard.delta).toBeGreaterThan(easy.delta);
    expect(hard.rating).toBeGreaterThan(easy.rating);
  });

  it("punishes easy misses more than hard misses", () => {
    const easy = scoreAnswer(1000, 1, false);
    const hard = scoreAnswer(1000, 5, false);
    expect(easy.delta).toBeLessThan(hard.delta);
  });

  it("never drops below zero", () => {
    expect(scoreAnswer(0, 1, false).rating).toBe(0);
  });

  it("maps ratings to tiers", () => {
    expect(tierFor(0)).toBe("Curious");
    expect(tierFor(1000)).toBe("Prompt");
    expect(tierFor(1799)).toBe("Reasoner");
    expect(tierFor(1800)).toBe("Post-Singularity");
  });

  it("keeps a gain smaller than half a point instead of rounding it away (#66)", () => {
    // 1800 against a d1 question (800): expected ~0.997, so the win is worth ~0.07.
    const { delta, rating } = scoreAnswer(1800, 1, true);
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(0.5);
    expect(rating).toBeGreaterThan(1800);
    expect(rating).toBeCloseTo(1800 + delta, 10);
  });

  it("accumulates many small gains instead of stalling", () => {
    let rating = 1800;
    for (let i = 0; i < 100; i++) rating = scoreAnswer(rating, 1, true).rating;
    expect(rating).toBeGreaterThan(1805);
  });

  it("applies a small loss symmetrically", () => {
    // A miss on a hard question by a weak player: expected ~0.003, loss ~0.07.
    const { delta, rating } = scoreAnswer(800, 5, false);
    expect(delta).toBeLessThan(0);
    expect(delta).toBeGreaterThan(-0.5);
    expect(rating).toBeLessThan(800);
  });

  it("stays unrounded but never below the floor", () => {
    expect(Number.isInteger(scoreAnswer(1010, 2, true).rating)).toBe(false);
    expect(scoreAnswer(0.01, 1, false).rating).toBe(0);
  });

  it("rounds only for display", () => {
    expect(displayRating(1234.4)).toBe(1234);
    expect(displayRating(1234.5)).toBe(1235);
    expect(displayRating(999.6)).toBe(1000);
  });

  it("judges the tier on the rating the player sees", () => {
    expect(tierFor(1799.6)).toBe("Post-Singularity"); // displays as 1800
    expect(tierFor(1799.4)).toBe("Reasoner");
  });

  it("moves a new player further than a settled one, smoothly (K schedule, #66, #120)", () => {
    expect(kFactor(0)).toBe(224);
    expect(kFactor(10)).toBe(124);
    expect(kFactor(30)).toBe(74);
    // Never rises with experience, and settles to the base K.
    const ks = Array.from({ length: 400 }, (_, n) => kFactor(n));
    for (let n = 1; n < ks.length; n++) expect(ks[n]!).toBeLessThan(ks[n - 1]!);
    expect(kFactor(100_000)).toBeCloseTo(24, 1);
    const fresh = scoreAnswer(1000, 2, true, 0).delta;
    expect(fresh).toBeCloseTo(224 * 0.5, 10);
    // No count means the settled K, so old call sites keep their numbers.
    expect(scoreAnswer(1000, 2, true).delta).toBeCloseTo(12, 10);
  });

  it.each([NaN, -1, Infinity])("treats an unusable answer count %s as settled", (n) => {
    expect(kFactor(n)).toBe(24);
  });
});
