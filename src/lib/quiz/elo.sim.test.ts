import { describe, expect, it } from "vitest";

import { CATEGORY_KEYS, type Question } from "../questions/schema";
import { seededRandom } from "./core";
import { TIERS, tierFor } from "./elo";
import {
  accuracyPlayer, guesser, perfectPlayer, simulateRun, skillPlayer, summarize,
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

const PLAYERS = 12;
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
    expect(s.reached).toBe(0);
  });

  it("settled rating rises with skill, and tracks true skill below the bank's ceiling", () => {
    const settled = [1000, 1200, 1400].map((skill) => summarize(play(skillPlayer(skill))).settled);
    expect(settled[0]!).toBeLessThan(settled[1]!);
    expect(settled[1]!).toBeLessThan(settled[2]!);
    [1000, 1200, 1400].forEach((skill, i) => expect(Math.abs(settled[i]! - skill)).toBeLessThan(60));
  });
});
