import { ConvexHttpClient } from "convex/browser";

import { publishedOnly } from "../src/lib/content/read.js";
import { api } from "../convex/_generated/api.js";
import { Fail, intFlag, parseCli, runMain } from "./lib/cli.mts";
import { loadBankStrict } from "./lib/content.mts";
import { DEV_URL, PROD_DEPLOYMENT, isProdUrl } from "./lib/deployments.mts";

/**
 * Seeds dummy players for stats development (#11).
 * Usage: npx tsx scripts/seed.mts [--url <convex-url>] [--users N] [--answers K] [--allow-prod]
 *
 * Seeds the dev deployment by default. It refuses the production deployment
 * (`--url`, or `CONVEX_URL` in the environment) unless `--allow-prod` is given:
 * the seed accounts use a password committed in this file, and fake players in
 * production would skew its population stats.
 *
 * Each seed signs up as seed{n}@seed.endless-ai.test, gets a spread of skill
 * (45–85% base accuracy) with per-category strengths/weaknesses so Elo,
 * category bars, and the population distribution look alive. Cleanup:
 * npx convex run seed:cleanupSeed [--deployment prod]
 */
const PASSWORD = "Seedtest123!";

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]!;

export async function main(argv: string[]): Promise<void> {
  const { values } = parseCli(
    "seed",
    { url: { type: "string" }, users: { type: "string" }, answers: { type: "string" }, "allow-prod": { type: "boolean" } },
    argv,
  );
  const url = values.url || process.env.CONVEX_URL || DEV_URL;
  if (isProdUrl(url) && !values["allow-prod"]) {
    throw new Fail(
      `refusing to seed ${url}: that is the production deployment (${PROD_DEPLOYMENT}), and seed players would land in its real population stats.\nPass --allow-prod if you really mean it.`,
    );
  }
  const USER_COUNT = intFlag("users", values.users, 12);
  const ANSWERS_EACH = intFlag("answers", values.answers, 80);

  // Seeding is local tooling; the full-bank endpoint is now admin-only.
  const bank = publishedOnly(loadBankStrict().questions).map((q) => ({ ...q, questionId: q.id }));
  if (bank.length === 0) throw new Error("Bank is empty, publish first.");
  const categories = [...new Set(bank.map((q) => q.category))];
  console.log(`bank: ${bank.length} questions, ${categories.length} categories`);

  for (let i = 0; i < USER_COUNT; i++) {
    const email = `seed${i}@seed.endless-ai.test`;
    const guest = new ConvexHttpClient(url);
    const signed = await guest.action(api.auth.signIn, {
      provider: "password",
      params: { email, password: PASSWORD, flow: "signUp" },
    } as never);
    const authed = new ConvexHttpClient(url);
    authed.setAuth(
      (signed as { tokens: { token: string } }).tokens.token,
    );
    await authed.mutation(api.users.ensureProfile, {});

    const skill = rand(0.45, 0.85);
    const strong = new Set([pick(categories), pick(categories)]);
    const weak = new Set([pick(categories), pick(categories)]);
    let correct = 0;
    for (let a = 0; a < ANSWERS_EACH; a++) {
      const q = pick(bank);
      let p = skill;
      if (strong.has(q.category)) p = Math.min(0.97, skill + 0.2);
      if (weak.has(q.category)) p = Math.max(0.15, skill - 0.25);
      const hit = Math.random() < p;
      if (hit) correct++;
      await authed.mutation(api.answers.answer, {
        questionId: q.questionId,
        picked: hit ? q.answer : pick(q.options.filter((o) => o !== q.answer)),
      });
    }
    const stats = await authed.query(api.answers.myStats, {});
    console.log(
      `${email}: ${correct}/${ANSWERS_EACH} picked-right, rating ${stats?.rating}, streak ${stats?.streak}`,
    );
  }
  console.log("done. cleanup: npx convex run seed:cleanupSeed [--deployment prod]");
}

await runMain(import.meta, main);
