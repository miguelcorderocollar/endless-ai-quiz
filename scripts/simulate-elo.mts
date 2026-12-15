/**
 * Where do simulated players of known skill settle on the real bank (#66)?
 * Plays N players per profile through the shared draw and Elo and prints the
 * settled rating, the tier mix and how fast the top tier is reached.
 *
 *   npm run simulate [-- --players 200 --answers 500]
 *
 * Offline and keyless: reads `content/questions`, never touches the network.
 */
import { publishedOnly } from "../src/lib/content/read";
import { intFlag, parseCli, runMain } from "./lib/cli.mts";
import { loadBankStrict } from "./lib/content.mts";
import { TIERS } from "../src/lib/quiz/elo";
import { seededRandom } from "../src/lib/quiz/core";
import {
  PLACEMENT_WINDOW, accuracyPlayer, guesser, perfectPlayer, simulateRun, skillPlayer, summarize, type Player,
} from "../src/lib/quiz/simulate";

export function main(argv: string[]): void {
  const { values } = parseCli("simulate", { players: { type: "string" }, answers: { type: "string" } }, argv);
  const players = intFlag("players", values.players, 200);
  const answers = intFlag("answers", values.answers, 500);

  const bank = publishedOnly(loadBankStrict().questions);

  const mix = [1, 2, 3, 4, 5].map((d) => `d${d} ${bank.filter((q) => q.difficulty === d).length}`);
  console.log(`bank ${bank.length} published (${mix.join(" · ")}); ${players} players x ${answers} answers\n`);

  const top = TIERS.at(-1)!;
  const profiles: [string, Player][] = [
    ["random guesser (25%)", guesser],
    ["50% accurate", accuracyPlayer(0.5)],
    ["70% accurate", accuracyPlayer(0.7)],
    ["85% accurate", accuracyPlayer(0.85)],
    ["95% accurate", accuracyPlayer(0.95)],
    ["perfect (100%)", perfectPlayer],
    ...[1000, 1200, 1400, 1600, 1800, 2000].map((skill): [string, Player] => [
      `true skill ${skill}`, skillPlayer(skill),
    ]),
  ];
  for (const [label, player] of profiles) {
    const runs = Array.from({ length: players }, (_, i) =>
      simulateRun(bank, player, answers, seededRandom(1000 + i)),
    );
    const s = summarize(runs, 100, top.min);
    const tiers = Object.entries(s.tiers).filter(([, share]) => share > 0)
      .map(([name, share]) => `${name} ${Math.round(share * 100)}%`).join(", ");
    console.log(
      `${label.padEnd(22)} settles ${s.settled.toFixed(0).padStart(5)} (${s.min.toFixed(0)}–${s.max.toFixed(0)})` +
        `  ${top.name} reached by ${Math.round(s.reached * 100)}%` +
        (s.meanAnswersToTarget ? ` in ~${Math.round(s.meanAnswersToTarget)} answers` : "") +
        `\n${"".padEnd(22)} final tier: ${tiers}`,
    );
    // Placement (#120): where the first 30 answers leave the player, under the
    // shipped K schedule and under the two it replaced, on the same seeds.
    const after30 = (k?: (n: number) => number) =>
      summarize(
        Array.from({ length: players }, (_, i) =>
          simulateRun(bank, player, PLACEMENT_WINDOW, seededRandom(1000 + i), undefined, k)),
        100, Infinity, PLACEMENT_WINDOW,
      );
    const now = after30();
    const flat = after30(() => 24);
    const step = after30((n) => (n < 30 ? 40 : 24));
    console.log(
      `${"".padEnd(22)} after ${PLACEMENT_WINDOW}: ${now.placed.toFixed(0)} (${now.placedMin.toFixed(0)}–${now.placedMax.toFixed(0)})` +
        `  | step 40/24: ${step.placed.toFixed(0)}  | flat 24: ${flat.placed.toFixed(0)}`,
    );
  }
}

await runMain(import.meta, main);
