import { readFileSync, writeFileSync } from "node:fs";

import { ConvexHttpClient } from "convex/browser";
import { type FunctionReference, getFunctionName } from "convex/server";

import { SUBMIT_BATCH_MAX } from "../src/lib/answers/outboxCore.js";
import { serverCountOf } from "../src/lib/quiz/progress.js";
import { publishedOnly } from "../src/lib/content/read.js";
import { api } from "../convex/_generated/api.js";
import { Fail, UsageError, intFlag, parseCli, runMain } from "./lib/cli.mts";
import { loadBankStrict } from "./lib/content.mts";
import { DEV_DEPLOYMENT, DEV_URL, PROD_DEPLOYMENT, isProdUrl } from "./lib/deployments.mts";
import {
  type Costs,
  DEFAULT_ANSWERS_PER_SESSION,
  type Phase,
  type Totals,
  aggregate,
  emptyTotals,
  capacity,
  formatPhaseTable,
  formatProjection,
  parseLogLines,
  perPlayer,
  projectMonth,
  sumPhase,
} from "./lib/loadtestUsage.mts";

/**
 * Measures what a signed-in player costs on the Convex free tier (#103).
 *
 *   npx tsx scripts/loadtest.mts [--players N] [--sessions S] [--answers K] [--batch-size B]
 *                                [--out run.json] [--keep]
 *   npx tsx scripts/loadtest.mts --cleanup run.json
 *   npx tsx scripts/loadtest.mts --analyze logs.jsonl --run run.json --answer-bytes N --account-bytes N
 *
 * RUN. Creates N throwaway password accounts on the DEV deployment
 * (`loadtest-<run>-<n>@example.invalid`) and plays each through the app's own
 * calls: the sign-up sync, then S sessions of K answers sent through
 * `answers:submitBatch` in chunks of B (the outbox's `SUBMIT_BATCH_MAX`, 25, by default), each
 * followed by a profile open (the seven queries `useProfileData` makes). The
 * phases run one after another with an idle gap between them, so the server's
 * log can be split by time. It then deletes the accounts through
 * `users:deleteAccount`, the same cascade a player's "delete account" runs.
 *
 * MEASURE. Run `npx convex logs --deployment careful-salmon-552 --jsonl --success`
 * into a file for the length of the run (see `docs/load-test.md`); `--analyze`
 * joins that stream to the run's phases. Each log entry carries the execution's
 * own `usageStats` (documents and bytes read and written, index rows), which is
 * the accounting the dashboard bills from.
 *
 * DEV ONLY. There is deliberately no flag to allow another deployment: the
 * target must be the dev deployment or a local backend, and production is
 * named in the refusal. A load test would also fill production with fake
 * players and skew its population stats.
 */
const PASSWORD = "Loadtest-throwaway-1!";
const MAX_PLAYERS = 50;
const ACCURACY = 0.7;
const MAX_ATTEMPTS = 6;
const RETRY_PAUSE_MS = 250;
export const EMAIL_DOMAIN = "example.invalid";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The deployment a load test may touch. Production is refused by name first so
 * the message says why; anything else that is not the dev deployment or a local
 * backend is refused too, because a custom domain or a preview can resolve to a
 * real population.
 */
export function resolveTarget(url: string): string {
  if (isProdUrl(url)) {
    throw new Fail(
      `refusing to load-test ${url}: that is the production deployment (${PROD_DEPLOYMENT}). The load test creates fake players and runs on dev (${DEV_DEPLOYMENT}) only.`,
    );
  }
  let host: string;
  try {
    host = new URL(url.includes("://") ? url : `https://${url}`).hostname;
  } catch {
    throw new UsageError(`--url is not a URL: ${url}`);
  }
  const isDev = host === `${DEV_DEPLOYMENT}.convex.cloud` || host === `${DEV_DEPLOYMENT}.convex.site`;
  if (!isDev && !LOCAL_HOSTS.has(host)) {
    throw new Fail(`refusing to load-test ${url}: only the dev deployment (${DEV_URL}) or a local backend is allowed.`);
  }
  return url;
}

export type RunReport = {
  runId: string;
  url: string;
  startedAt: string;
  players: number;
  sessions: number;
  answersPerSession: number;
  batchSize: number;
  phases: Phase[];
  emails: string[];
  /** Calls this script made, by phase and function: what the server's log should confirm. */
  clientCalls: Record<string, Record<string, number>>;
  outcomes: Record<string, number>;
  /** Eligible players the profile's population query saw in the last profile open. */
  population: number | null;
  cleanedUp: boolean;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** mulberry32: a seeded generator, so a run's answers can be repeated. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Runs `fn` over the items, `limit` at a time. After a failure no new item
 * starts, every call already running finishes, and then the first error is
 * thrown, so nothing is still writing when the caller reacts to it.
 */
async function pool<T>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        await fn(items[i]!, i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, worker));
  const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (rejected) throw rejected.reason;
}

type BankQuestion = { questionId: string; answer: string; options: string[] };

class Recorder {
  phase = "";
  readonly calls: Record<string, Record<string, number>> = {};
  readonly outcomes: Record<string, number> = {};
  bump(outcome: string): void {
    this.outcomes[outcome] = (this.outcomes[outcome] ?? 0) + 1;
  }
  count(ref: FunctionReference<"query" | "mutation" | "action">): void {
    const phase = (this.calls[this.phase] ??= {});
    const name = getFunctionName(ref);
    phase[name] = (phase[name] ?? 0) + 1;
  }
}

type Player = {
  email: string;
  client: ConvexHttpClient;
  picks: BankQuestion[];
  /**
   * The server answer count the player's done list is known to match, as the
   * app keeps it (`apps/mobile/src/lib/doneSync.ts`, #239). Unset until the
   * list is first read; the launch skips `progress:doneIds` while `myStats`
   * says the count has not moved.
   */
  doneSynced?: number;
};

async function signIn(url: string, email: string, flow: "signUp" | "signIn", recorder?: Recorder): Promise<ConvexHttpClient> {
  const guest = new ConvexHttpClient(url);
  recorder?.count(api.auth.signIn);
  const signed = (await guest.action(api.auth.signIn, {
    provider: "password",
    params: { email, password: PASSWORD, flow },
  } as never)) as { tokens?: { token: string } | null };
  const token = signed.tokens?.token;
  if (!token) throw new Fail(`sign-in for ${email} returned no token`);
  const authed = new ConvexHttpClient(url);
  authed.setAuth(token);
  return authed;
}

/**
 * What the app sends when it starts with a stored session (`ClaimOnSignIn` →
 * `syncOnSignIn`): its latch is a ref, so every launch runs it, not only the
 * first. A new account has no stats to claim, so the existing-account branch
 * reads its stats and then its done list, unless the count in `myStats` is the
 * one the device's list was last known to match (#239): this single-device
 * player's own answers keep it matching, so only its first launch reads the list.
 */
async function launch(player: Player, recorder: Recorder): Promise<void> {
  const { client } = player;
  recorder.count(api.users.ensureProfile);
  await client.mutation(api.users.ensureProfile, {});
  recorder.count(api.users.me);
  await client.query(api.users.me, {});
  recorder.count(api.users.claimProgress);
  await client.mutation(api.users.claimProgress, { rating: 1000, answered: 0, correct: 0 });
  recorder.count(api.answers.myStats);
  const stats = await client.query(api.answers.myStats, {});
  const count = stats ? serverCountOf(stats) : undefined;
  if (count !== undefined && count === player.doneSynced) return;
  recorder.count(api.progress.doneIds);
  await client.query(api.progress.doneIds, {});
  if (count !== undefined) player.doneSynced = count;
}

/** One session's answers, flushed in chunks the way `runDrain` sends them. */
async function play(
  player: Player, recorder: Recorder, picks: BankQuestion[], batchSize: number, random: () => number,
): Promise<void> {
  const now = Date.now();
  const items = picks.map((q, i) => {
    const hit = random() < ACCURACY;
    const wrong = q.options.filter((o) => o !== q.answer);
    return {
      eventId: crypto.randomUUID(),
      questionId: q.questionId,
      picked: hit || wrong.length === 0 ? q.answer : wrong[Math.floor(random() * wrong.length)]!,
      answeredAt: now - (picks.length - i) * 4000,
    };
  });
  for (let at = 0; at < items.length; at += batchSize) {
    const chunk = items.slice(at, at + batchSize);
    // A failed call parks the batch and the outbox sends it again on its next
    // flush, so the same chunk is retried here after a short pause. A retry is
    // a real call: it counts in `clientCalls` and shows up in the server's log.
    for (let attempt = 1; ; attempt++) {
      recorder.count(api.answers.submitBatch);
      try {
        const reply = await player.client.mutation(api.answers.submitBatch, { items: chunk });
        for (const result of reply.results) recorder.bump(result.status);
        // The app's rule (`drainReconcile.ts`): the stored count follows this
        // device's own answers, and only when they explain the server's count.
        const recorded = reply.results.filter((r) => r.status === "recorded").length;
        if (player.doneSynced !== undefined && reply.serverAnswered === player.doneSynced + recorded && recorded > 0) {
          player.doneSynced = reply.serverAnswered;
        }
        break;
      } catch (e) {
        const reason = e instanceof Error && e.message.includes("OptimisticConcurrencyControlFailure") ? "occ" : "error";
        recorder.bump(`failed_${reason}`);
        if (attempt >= MAX_ATTEMPTS) {
          recorder.bump("gave_up");
          break;
        }
        await sleep(RETRY_PAUSE_MS * attempt * (0.5 + random()));
      }
    }
  }
}

/** The queries `useProfileData` subscribes to, all at once, as React mounts them. Returns the population it saw. */
async function openProfile(player: Player, recorder: Recorder): Promise<number> {
  const { client } = player;
  const run = <R,>(ref: FunctionReference<"query">, call: () => Promise<R>): Promise<R> => {
    recorder.count(ref);
    return call();
  };
  const [, , , population] = await Promise.all([
    run(api.users.me, () => client.query(api.users.me, {})),
    run(api.answers.myStats, () => client.query(api.answers.myStats, {})),
    run(api.progress.profile, () => client.query(api.progress.profile, {})),
    run(api.stats.distribution, () => client.query(api.stats.distribution, {})),
  ]);
  return population.count;
}

/**
 * An account that is not there, or is already being deleted, is clean. That is
 * what lets `--cleanup` finish a run that crashed part-way, or one that is run
 * twice: the server answers a sign-in to an unknown email with
 * `InvalidAccountId` and refuses a session for an account mid-deletion.
 */
const alreadyClean = (e: unknown): boolean =>
  /InvalidAccountId|Account unavailable or being deleted/.test(e instanceof Error ? e.message : String(e));

async function deleteAccounts(url: string, emails: readonly string[], concurrency: number): Promise<number> {
  let clean = 0;
  // A fresh sign-in each: `deleteAccount` wants a session under five minutes old.
  await pool(emails, concurrency, async (email) => {
    let client: ConvexHttpClient;
    try {
      client = await signIn(url, email, "signIn");
    } catch (e) {
      if (alreadyClean(e)) clean++;
      else console.error(`could not delete ${email}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    try {
      await client.mutation(api.users.deleteAccount, {});
      clean++;
    } catch (e) {
      console.error(`could not delete ${email}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
  return clean;
}

function readJson<T>(file: string): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (e) {
    throw new Fail(`cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseCli(
    "loadtest",
    {
      url: { type: "string" },
      players: { type: "string" },
      sessions: { type: "string" },
      answers: { type: "string" },
      "batch-size": { type: "string" },
      concurrency: { type: "string" },
      "gap-ms": { type: "string" },
      seed: { type: "string" },
      out: { type: "string" },
      keep: { type: "boolean" },
      cleanup: { type: "string" },
      analyze: { type: "string" },
      run: { type: "string" },
      "skew-ms": { type: "string" },
      "answer-bytes": { type: "string" },
      "account-bytes": { type: "string" },
    },
    argv,
  );
  // The guard comes first: before the bank is read, a file is opened or a client is built.
  const url = resolveTarget(values.url || process.env.CONVEX_URL || DEV_URL);

  if (values.analyze) return analyze(values);
  const concurrency = intFlag("concurrency", values.concurrency, 5);

  if (values.cleanup) {
    const report = readJson<RunReport>(values.cleanup);
    const deleted = await deleteAccounts(url, report.emails, concurrency);
    console.log(`deleted ${deleted} of ${report.emails.length} accounts`);
    report.cleanedUp = deleted === report.emails.length;
    writeFileSync(values.cleanup, JSON.stringify(report, null, 2));
    return deleted === report.emails.length ? 0 : 1;
  }

  const players = intFlag("players", values.players, 20);
  if (players > MAX_PLAYERS) {
    throw new UsageError(`--players ${players} is more than ${MAX_PLAYERS}: this is the free tier, and sign-ups are limited to 100 an hour.`);
  }
  const sessions = intFlag("sessions", values.sessions, 3);
  const answersPerSession = intFlag("answers", values.answers, DEFAULT_ANSWERS_PER_SESSION);
  const batchSize = Math.min(intFlag("batch-size", values["batch-size"], SUBMIT_BATCH_MAX), SUBMIT_BATCH_MAX);
  const gapMs = values["gap-ms"] === undefined ? 4000 : Number(values["gap-ms"]);
  if (!Number.isFinite(gapMs) || gapMs < 0) throw new UsageError(`--gap-ms must be 0 or more, got "${values["gap-ms"]}"`);

  const bank = publishedOnly(loadBankStrict().questions).map((q) => ({ questionId: q.id, answer: q.answer, options: q.options }));
  if (bank.length < answersPerSession * sessions) throw new Fail("the bank is too small for this many answers per player.");

  const runId = Date.now().toString(36);
  const random = rng(values.seed ? Number(values.seed) : Date.now());
  const recorder = new Recorder();
  const phases: Phase[] = [];
  const planned = Array.from({ length: players }, (_, i) => `loadtest-${runId}-${i + 1}@${EMAIL_DOMAIN}`);
  /** Only accounts whose sign-up succeeded: what `--cleanup` has to delete. */
  const emails: string[] = [];
  const roster: Player[] = [];
  let population: number | null = null;

  const phase = async (name: string, body: () => Promise<void>) => {
    if (phases.length > 0) await sleep(gapMs);
    recorder.phase = name;
    const startMs = Date.now();
    await body();
    phases.push({ name, startMs, endMs: Date.now() });
    console.log(`${name}: ${players} players in ${((Date.now() - startMs) / 1000).toFixed(1)}s`);
  };
  const report = (cleanedUp: boolean): RunReport => ({
    runId, url, startedAt: new Date(phases[0]?.startMs ?? Date.now()).toISOString(), players, sessions, answersPerSession, batchSize,
    phases, emails, clientCalls: recorder.calls, outcomes: recorder.outcomes, population, cleanedUp,
  });

  console.log(`load test ${runId} on ${url}: ${players} players, ${sessions} sessions of ${answersPerSession} answers in batches of ${batchSize}`);
  let deleted = false;
  let failure: { error: unknown } | null = null;
  try {
    await phase("signup", async () => {
      // One at a time whatever `--concurrency` says: every sign-up charges the
      // one `signUpGlobal` rate-limit document, so five at once conflict on it
      // and the loser fails. Sign-up is not what the concurrency is testing.
      await pool(planned, 1, async (email) => {
        const client = await signIn(url, email, "signUp", recorder);
        emails.push(email);
        // Each player's questions are distinct across sessions, as the draw's done list makes them.
        const order = bank.map((q) => ({ q, r: random() })).sort((a, b) => a.r - b.r).map((x) => x.q);
        roster.push({ email, client, picks: order.slice(0, answersPerSession * sessions) });
      });
    });
    for (let s = 1; s <= sessions; s++) {
      await phase(`s${s}-launch`, () => pool(roster, concurrency, (player) => launch(player, recorder)));
      await phase(`s${s}-play`, () =>
        pool(roster, concurrency, (player) =>
          play(player, recorder, player.picks.slice((s - 1) * answersPerSession, s * answersPerSession), batchSize, random)),
      );
      await phase(`s${s}-profile`, () =>
        pool(roster, concurrency, async (player) => {
          population = await openProfile(player, recorder);
        }),
      );
    }
    const outcomes = Object.entries(recorder.outcomes).map(([k, n]) => `${k} ${n}`).join(", ");
    console.log(`results: ${outcomes}`);
    if ((recorder.outcomes.recorded ?? 0) < players * answersPerSession * sessions) {
      console.error("some answers were not recorded (a question missing from dev? the rate limit?). Publish the bank to dev and re-run: the numbers below are not a full session.");
    }
    if (!values.keep) {
      // The gap keeps the deletion cascade out of the last phase's window in the log.
      await sleep(gapMs);
      const count = await deleteAccounts(url, emails, concurrency);
      deleted = count === emails.length;
      console.log(`deleted ${count} of ${emails.length} accounts`);
    }
  } catch (e) {
    failure = { error: e };
    throw e;
  } finally {
    // Whatever happened, say where the accounts are. A run file that cannot be
    // written must not hide the error that ended the run.
    let written = false;
    if (values.out) {
      try {
        writeFileSync(values.out, JSON.stringify(report(deleted), null, 2));
        written = true;
      } catch (e) {
        if (!failure) throw e;
        console.error(`could not write ${values.out}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!deleted) {
      if (failure) console.log("the run stopped early. An account whose sign-up call failed is not in the run file.");
      console.log(
        written
          ? `accounts kept. Delete them with: npx tsx scripts/loadtest.mts --cleanup ${values.out}`
          : `accounts NOT deleted and no run file to clean up from. Delete them with: npx convex run seed:cleanupSeed '{"domain":"@${EMAIL_DOMAIN}"}' --deployment ${DEV_DEPLOYMENT}`,
      );
    }
  }
  console.log(JSON.stringify({ runId, phases }, null, 0));
  return 0;
}

const num = (flag: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new UsageError(`--${flag} must be a number, got "${value}"`);
  return n;
};

/** Joins a saved log stream to a run's phases and prints the per-session costs and the monthly projection. */
function analyze(values: { analyze?: string; run?: string; "skew-ms"?: string; "answer-bytes"?: string; "account-bytes"?: string }): number {
  if (!values.run) throw new UsageError("--analyze needs --run <run.json>");
  const run = readJson<RunReport>(values.run);
  const entries = parseLogLines(readFileSync(values.analyze!, "utf8"));
  const usage = aggregate(entries, run.phases, num("skew-ms", values["skew-ms"]) ?? 0);
  const n = run.players;

  console.log(`run ${run.runId}: ${n} players, ${run.sessions} sessions of ${run.answersPerSession} answers, batches of ${run.batchSize}; ${entries.length} log entries`);
  console.log(`results: ${Object.entries(run.outcomes).map(([k, c]) => `${k} ${c}`).join(", ")}\n`);
  console.log("Per player, by phase and function (log: executions the deployment recorded)\n");
  console.log(formatPhaseTable(usage, n));

  console.log("\nCalls this script made against what the log recorded (a log count above ours is other traffic on the deployment or component calls)\n");
  console.log("| phase | ours | logged |\n|---|---:|---:|");
  for (const p of run.phases) {
    const ours = Object.values(run.clientCalls[p.name] ?? {}).reduce((a, b) => a + b, 0);
    console.log(`| ${p.name} | ${ours} | ${sumPhase(usage.get(p.name)).calls} |`);
  }

  const sum = (...names: string[]): Totals => {
    const t = emptyTotals();
    for (const name of names) for (const [k, v] of Object.entries(sumPhase(usage.get(name)))) t[k as keyof Totals] += v;
    return perPlayer(t, n);
  };
  const cost = (t: Totals) => ({ calls: t.calls, ioBytes: t.readBytes + t.writeBytes });
  const answerBytes = num("answer-bytes", values["answer-bytes"]);
  const accountBytes = num("account-bytes", values["account-bytes"]);
  const sessionCosts = Array.from({ length: run.sessions }, (_, i) => cost(sum(`s${i + 1}-launch`, `s${i + 1}-play`, `s${i + 1}-profile`)));
  console.log("\nPer player\n");
  console.log("| unit | calls | I/O KB |\n|---|---:|---:|");
  console.log(`| sign-up (once) | ${cost(sum("signup")).calls.toFixed(1)} | ${(cost(sum("signup")).ioBytes / 1024).toFixed(1)} |`);
  sessionCosts.forEach((c, i) => {
    console.log(`| session ${i + 1} (answers ${i * run.answersPerSession + 1}-${(i + 1) * run.answersPerSession}) | ${c.calls.toFixed(1)} | ${(c.ioBytes / 1024).toFixed(1)} |`);
  });
  if (answerBytes === undefined || accountBytes === undefined) {
    console.log("\nPass --answer-bytes and --account-bytes (see docs/load-test.md) for the monthly projection.");
    return 0;
  }
  const costs: Costs = { onboarding: cost(sum("signup")), sessions: sessionCosts, answerStorageBytes: answerBytes, accountStorageBytes: accountBytes };
  console.log("\nA month at free-tier limits (1M calls, 10^9 B database I/O, 5x10^8 B storage). Calls and I/O reset every month; storage accumulates, so its column is what this month adds\n");
  console.log("| scenario | load | calls | database I/O | storage added |\n|---|---|---:|---:|---:|");
  const scenarios = [
    { name: "Normal", appSessionsPerDay: 100, accounts: 300 },
    { name: "Viral", appSessionsPerDay: 1000, accounts: 3000 },
  ];
  const projections = scenarios.map((scenario) => projectMonth(costs, scenario, run.answersPerSession));
  for (const p of projections) console.log(formatProjection(p));
  console.log("");
  for (const p of projections) {
    console.log(`${p.scenario.name} storage, nothing pruned: ${(p.pct.storage * 2).toFixed(0)}% after month 2, full after ${p.storageMonthsToFull.toFixed(1)} months`);
  }
  const cap = capacity(costs, 10, run.answersPerSession);
  console.log(
    `\ncapacity at 10 sessions per account: ${cap.calls.toLocaleString("en")} sessions a month on calls, ${cap.io.toLocaleString("en")} a month on database I/O; storage holds ${cap.storage.toLocaleString("en")} sessions in all, not a month (the smallest of the first two is the monthly limit)`,
  );
  return 0;
}

await runMain(import.meta, main);
