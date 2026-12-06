/**
 * Where do simulated players of known skill settle on the real bank (#66)?
 * Plays N players per profile through the shared draw and Elo and prints the
 * settled rating, the tier mix and how fast the top tier is reached.
 *
 *   npm run simulate [-- --players 200 --answers 500]
 *
 * Offline and keyless: reads `content/questions`, never touches the network.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { questionSchema, type Question } from "../src/lib/questions/schema";
import { TIERS } from "../src/lib/quiz/elo";
import { seededRandom } from "../src/lib/quiz/core";
import {
  accuracyPlayer, guesser, perfectPlayer, simulateRun, skillPlayer, summarize, type Player,
} from "../src/lib/quiz/simulate";

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
};
const players = arg("players", 200);
const answers = arg("answers", 500);

const dir = "content/questions";
const bank: Question[] = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .flatMap((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as unknown[])
  .map((row) => questionSchema.parse(row))
  .filter((q) => q.status === "published");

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
}
