import { describe, expect, it } from "vitest";

import { CATEGORY_KEYS } from "../questions/categories";
import type { Question } from "../questions/schema";
import { seededRandom } from "./core";
import { TIERS, displayRating, tierFor } from "./elo";
import {
  PLACEMENT_WINDOW, accuracyPlayer, guesser, perfectPlayer, simulateRun, skillPlayer, summarize,
} from "./simulate";

/**
 * The ladder, measured (#66). Simulated players of known skill play the real
 * draw and the real Elo over a bank with today's difficulty mix, and the test
 * asserts where they settle. A synthetic bank, so adding questions to
 * `content/` cannot flip it; `npm run simulate` runs the same players on the
 * real one.
 */
const MIX = [242, 485, 268, 39, 1]; // published d1..d5 on 2026-12-06

const bank: Question[] = MIX.flatMap((count, d) =>
  Array.from({ length: count }, (_, i): Question => ({
    id: `sim-${d + 1}-${String(i).padStart(4, "0")}`,
    text: "A simulated question with enough text to be real",
    options: ["alpha", "bravo", "charlie", "delta"],
    answer: "bravo",
    category: CATEGORY_KEYS[i % CATEGORY_KEYS.length]!,
    tags: [],
    difficulty: d + 1,
    explanation: "An explanation with enough length to pass.",
    source: { kind: "none" },
    answerAliases: [],
    status: "published",
    addedAt: "2026-01-01",
  })),
);

/**
 * Six seeded players per case, 500 answers each. The seeds are fixed, so a run
 * is deterministic; the count only decides how far the mean can wander if the
 * draw or the Elo changes. Measured with these seeds against each bound:
 *   guesser          settles 794, worst player 854   (bound < 900: 46 clear)
 *   70% accurate     settles 1268, range 1221-1296   (bound 1100-1400: 121+ clear)
 *   skill 1000/1200/1400 settle 1029/1221/1422        (error <= 29, bound 60)
 * A player's settled rating has a spread of about 40, so the mean of six has a
 * standard error near 16: the 60-point bound is ~4 sigma. The previous 12
 * players (3.6 s) bought no margin the assertions needed.
 */
const PLAYERS = 6;
const ANSWERS = 500;
const top = TIERS.at(-1)!;

function play(player: Parameters<typeof simulateRun>[1]) {
  return Array.from({ length: PLAYERS }, (_, i) =>
    simulateRun(bank, player, ANSWERS, seededRandom(7000 + i)),
  );
}

describe("ladder simulation on today's bank mix", () => {
  it("a perfect player reaches Post-Singularity within 500 answers", () => {
    const runs = play(perfectPlayer);
    const s = summarize(runs, 100, top.min);
    expect(s.reached).toBe(1);
    expect(s.meanAnswersToTarget!).toBeLessThanOrEqual(ANSWERS);
    for (const r of runs) expect(tierFor(r.ratings.at(-1)!)).toBe(top.name);
  });

  it("a random guesser settles below 900", () => {
    const s = summarize(play(guesser));
    expect(s.settled).toBeLessThan(900);
    expect(s.max).toBeLessThan(900);
  });

  it("a 70%-accurate player settles in the middle", () => {
    const s = summarize(play(accuracyPlayer(0.7)));
    expect(s.settled).toBeGreaterThan(1100);
    expect(s.settled).toBeLessThan(1400);
  });

  it("settled rating rises with skill, and tracks true skill below the bank's ceiling", () => {
    const settled = [1000, 1200, 1400].map((skill) => summarize(play(skillPlayer(skill))).settled);
    expect(settled[0]!).toBeLessThan(settled[1]!);
    expect(settled[1]!).toBeLessThan(settled[2]!);
    [1000, 1200, 1400].forEach((skill, i) => expect(Math.abs(settled[i]! - skill)).toBeLessThan(60));
  });

  it("a new player finds their level within the first 30 answers (K schedule)", () => {
    // A true-1400 player starts at 1000; with the placement K the mean is 1285
    // by answer 30 (measured with these seeds), so the bound has a wide margin.
    const at30 = Array.from({ length: 20 }, (_, i) =>
      simulateRun(bank, skillPlayer(1400), 30, seededRandom(9000 + i)).ratings.at(-1)!,
    );
    const mean = at30.reduce((a, b) => a + b, 0) / at30.length;
    expect(mean).toBeGreaterThan(1150);
  });
});

/**
 * Placement (#120). Same seeds, same draw, same bank; only K changes. The two
 * baselines are the flat K=24 the game shipped with and #66's 40-then-24 step,
 * so a pass here shows the shipped schedule helps, not merely that it moves.
 */
describe("placement: the first 30 answers", () => {
  const FLAT = () => 24;
  const STEP = (answered: number) => (answered < 30 ? 40 : 24);
  const PLACEMENT_PLAYERS = 12;
  const placed = (player: Parameters<typeof simulateRun>[1], k?: (n: number) => number) =>
    Array.from({ length: PLACEMENT_PLAYERS }, (_, i) =>
      simulateRun(bank, player, PLACEMENT_WINDOW, seededRandom(7000 + i), undefined, k),
    );
  const meanAt30 = (runs: ReturnType<typeof placed>) => summarize(runs, 100, Infinity, PLACEMENT_WINDOW).placed;

  it("a perfect player reaches 1600 within 30 answers", () => {
    for (const r of placed(perfectPlayer)) {
      expect(displayRating(r.ratings.at(-1)!)).toBeGreaterThanOrEqual(1600);
    }
  });

  it("a random guesser does not exceed 1100 after 30 answers", () => {
    const s = summarize(placed(guesser), 100, Infinity, PLACEMENT_WINDOW);
    expect(s.placedMax).toBeLessThanOrEqual(1100);
  });

  it("a perfect player is further along than under flat K=24 or the #66 step", () => {
    const shipped = meanAt30(placed(perfectPlayer));
    expect(shipped).toBeGreaterThan(meanAt30(placed(perfectPlayer, STEP)) + 100);
    expect(shipped).toBeGreaterThan(meanAt30(placed(perfectPlayer, FLAT)) + 250);
  });

  it("a skilled player lands closer to their level than under flat K=24 or the #66 step", () => {
    const miss = (k?: (n: number) => number) => Math.abs(meanAt30(placed(skillPlayer(1400), k)) - 1400);
    expect(miss()).toBeLessThan(miss(STEP));
    expect(miss()).toBeLessThan(miss(FLAT));
  });

  it("a weak player is not placed higher than flat K=24 would place them", () => {
    const shipped = meanAt30(placed(guesser));
    expect(shipped).toBeLessThanOrEqual(meanAt30(placed(guesser, FLAT)) + 100);
    expect(shipped).toBeLessThan(1000);
  });
});
