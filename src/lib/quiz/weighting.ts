/**
 * Draw weighting (#32): how strongly a question suits a player, and a weighted
 * sample without replacement. The draw itself (eligibility, the exploration
 * floor, pages) is in `core.ts`, which is the only caller.
 */
import { difficultyRating } from "./elo";

/**
 * Gaussian width for the Elo-matched draw (#32). σ ≈ 250: neighbors likely,
 * two bands away rare, extremes ~exploration only.
 */
const MATCH_SIGMA = 250;

/** Gaussian weight of a question difficulty for a player rating. */
export function matchWeight(difficulty: number, playerRating: number): number {
  const d = difficultyRating(difficulty) - playerRating;
  return Math.exp(-(d * d) / (2 * MATCH_SIGMA * MATCH_SIGMA));
}

/**
 * Weighted sample without replacement. Pure (injectable random) so the client
 * draw and the server draw (#25) share it. Zero/negative total weight falls
 * back to uniform rather than returning nothing.
 */
export function weightedSample<T>(
  items: T[],
  weights: number[],
  count: number,
  random: () => number,
): T[] {
  const remaining = items.map((_, i) => i);
  const w = items.map((_, i) => Math.max(0, weights[i] ?? 0));
  const out: T[] = [];
  while (out.length < Math.min(count, items.length) && remaining.length > 0) {
    const total = w.reduce((a, b) => a + b, 0);
    let at: number;
    if (total > 0) {
      let r = random() * total;
      at = remaining.length - 1;
      for (let i = 0; i < remaining.length; i++) {
        r -= w[i]!;
        if (r <= 0) {
          at = i;
          break;
        }
      }
    } else {
      at = Math.floor(random() * remaining.length);
    }
    out.push(items[remaining[at]!]!);
    remaining.splice(at, 1);
    w.splice(at, 1);
  }
  return out;
}
