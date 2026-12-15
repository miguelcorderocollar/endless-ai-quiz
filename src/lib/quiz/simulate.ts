/**
 * Plays simulated players through the real draw and the real Elo (#66), so the
 * ladder's reachable range is measured, not guessed. Pure: the caller injects
 * `random`, so a seed makes a run reproducible. Used by `elo.sim.test.ts` and
 * `scripts/simulate-elo.mts`.
 *
 * Tooling, not app code, yet it lives in the core on purpose: it must drive
 * the exact `nextQuestion` and `applyAnswer` the apps ship, and being here keeps
 * it under the same purity rule, so a simulation cannot quietly depend on a
 * browser or a framework that the real draw does not have. No app imports it.
 */
import type { Question } from "../questions/schema";
import { EMPTY_PROGRESS, type SavedProgress } from "./progress";
import { applyAnswer, nextQuestion } from "./core";
import { difficultyRating, displayRating, kFactor, tierFor } from "./elo";

/** Chance of answering a given question right. `random` is unused by today's players; it is there for stochastic ones. */
export type Player = (question: Pick<Question, "difficulty">, random: () => number) => number;

/** Always right. */
export const perfectPlayer: Player = () => 1;
/** Four options, no knowledge: a quarter of picks land. */
export const guesser: Player = () => 0.25;
/** Constant accuracy, whatever the question. */
export const accuracyPlayer = (p: number): Player => () => p;

/**
 * A player of true strength `skill` on the Elo scale: right with the odds Elo
 * itself predicts against the question's rating, never below blind guessing.
 * An unbiased Elo converges to `skill`; the gap between the two is the bias.
 */
export const skillPlayer = (skill: number): Player => (q) =>
  Math.max(0.25, 1 / (1 + 10 ** ((difficultyRating(q.difficulty) - skill) / 400)));

type RunResult = {
  /** Rating after each answer, in order. */
  ratings: number[];
  /** Answers given; shorter than requested only if the bank ran out. */
  answered: number;
};

/** One endless run: draw, answer by the player's odds, score with the shared core. */
export function simulateRun(
  bank: readonly Question[],
  player: Player,
  answers: number,
  random: () => number,
  start: SavedProgress = EMPTY_PROGRESS,
  /**
   * Replace the K schedule, to measure the shipped one against a baseline on
   * the same seeds. The move is the shared `applyAnswer` move, rescaled by
   * `k(answered) / kFactor(answered)`, so no Elo maths is restated here.
   */
  k?: (answered: number) => number,
): RunResult {
  let progress = start;
  const seen = new Set<string>();
  const ratings: number[] = [];
  for (let i = 0; i < answers; i++) {
    const q = nextQuestion(bank, { seen, categories: new Set(), rating: progress.rating }, random);
    if (!q) break;
    seen.add(q.id);
    const correct = random() < player(q, random);
    const before = progress;
    progress = applyAnswer(before, { question: q, correct, now: i });
    if (k) {
      const scale = k(before.answered) / kFactor(before.answered);
      progress = { ...progress, rating: Math.max(0, before.rating + (progress.rating - before.rating) * scale) };
    }
    ratings.push(progress.rating);
  }
  return { ratings, answered: ratings.length };
}

/** Answers that count as placement when reporting where a new player landed (#120). */
export const PLACEMENT_WINDOW = 30;

type Summary = {
  /** Mean rating over the last `window` answers, averaged across players. */
  settled: number;
  min: number;
  max: number;
  /** Mean rating after `placementAnswers` answers: where placement left the player. */
  placed: number;
  /** Lowest and highest rating any player had after `placementAnswers` answers. */
  placedMin: number;
  placedMax: number;
  /** Share of players whose final rating reached each tier name. */
  tiers: Record<string, number>;
  /** Mean answer index (1-based) at which a player first reached `reachTarget`, or null if none did. */
  meanAnswersToTarget: number | null;
  reached: number;
};

export function summarize(
  runs: RunResult[],
  window = 100,
  reachTarget = Infinity,
  placementAnswers = PLACEMENT_WINDOW,
): Summary {
  const placedAt = runs.map((r) => r.ratings[Math.min(placementAnswers, r.ratings.length) - 1] ?? 0);
  const finals = runs.map((r) => {
    const tail = r.ratings.slice(-window);
    return tail.reduce((a, b) => a + b, 0) / Math.max(1, tail.length);
  });
  const tiers: Record<string, number> = {};
  for (const r of runs) {
    const name = tierFor(r.ratings.at(-1) ?? 0);
    tiers[name] = (tiers[name] ?? 0) + 1 / runs.length;
  }
  const hits = runs
    .map((r) => r.ratings.findIndex((x) => displayRating(x) >= reachTarget))
    .filter((i) => i >= 0)
    .map((i) => i + 1);
  return {
    settled: finals.reduce((a, b) => a + b, 0) / finals.length,
    min: Math.min(...finals),
    max: Math.max(...finals),
    placed: placedAt.reduce((a, b) => a + b, 0) / placedAt.length,
    placedMin: Math.min(...placedAt),
    placedMax: Math.max(...placedAt),
    tiers,
    meanAnswersToTarget: hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : null,
    reached: hits.length / runs.length,
  };
}
