/**
 * Pure maths for `scripts/loadtest.mts` (#103): read the Convex function log
 * stream, attribute every execution to the phase of the run it happened in, and
 * turn the per-player cost into a monthly projection against the free tier.
 * No network and no file access here, so a test can feed it fixtures.
 *
 * The log stream is what `npx convex logs --jsonl --success` prints. Every
 * `Completion` entry carries `usageStats`, which is the same accounting the
 * dashboard bills from, per execution: documents read, bytes read and written
 * and index rows written. That is how this measures database I/O without the
 * dashboard.
 */

export type UsageStats = {
  databaseReadBytes?: number;
  databaseWriteBytes?: number;
  databaseIoReadBytes?: number;
  databaseIoWriteBytes?: number;
  databaseReadDocuments?: number;
  databaseWriteDocuments?: number;
  databaseWriteIndexRows?: number;
  networkEgressBytes?: number;
};

export type LogEntry = {
  kind?: string;
  udfType?: string;
  componentPath?: string | null;
  identifier?: string;
  /** Seconds since the epoch, fractional. */
  timestamp?: number;
  cachedResult?: boolean;
  caller?: string;
  executionTime?: number;
  error?: unknown;
  usageStats?: UsageStats;
};

export type Phase = { name: string; startMs: number; endMs: number };

export type Totals = {
  calls: number;
  errors: number;
  cached: number;
  readDocs: number;
  readBytes: number;
  writeDocs: number;
  writeBytes: number;
  indexRows: number;
  egressBytes: number;
};

export const emptyTotals = (): Totals => ({
  calls: 0, errors: 0, cached: 0, readDocs: 0, readBytes: 0, writeDocs: 0, writeBytes: 0, indexRows: 0, egressBytes: 0,
});

/** Database I/O the free tier meters: document and index data moved between functions and the database. */
export const ioBytes = (t: Totals): number => t.readBytes + t.writeBytes;

export function addTotals(into: Totals, from: Totals): Totals {
  for (const key of Object.keys(into) as (keyof Totals)[]) into[key] += from[key];
  return into;
}

/** Parses `convex logs --jsonl` output. The CLI prints banner lines on the same stream; anything that is not a JSON object is skipped. */
export function parseLogLines(text: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") entries.push(parsed as LogEntry);
    } catch {
      /* a truncated last line */
    }
  }
  return entries;
}

/** A function as the log names it, with its component when it runs in one (the rate limiter, for example). */
export const entryName = (e: LogEntry): string =>
  `${e.componentPath ? `${e.componentPath}/` : ""}${e.identifier ?? "?"}`;

/**
 * Which phase an execution belongs to, by its timestamp. The phases are
 * separated by an idle gap, so the boundary between two phases is the middle of
 * the gap; anything before the first phase or after the last is not ours.
 * `skewMs` shifts the log's clock onto the machine's, for a clock that is off.
 */
export function phaseOf(timestampMs: number, phases: readonly Phase[], tailMs = 2000): string | null {
  if (phases.length === 0) return null;
  const first = phases[0]!;
  if (timestampMs < first.startMs - 500) return null;
  for (let i = 0; i < phases.length; i++) {
    const next = phases[i + 1];
    const boundary = next ? (phases[i]!.endMs + next.startMs) / 2 : phases[i]!.endMs + tailMs;
    if (timestampMs < boundary) return phases[i]!.name;
  }
  return null;
}

export type PhaseUsage = Map<string, Map<string, Totals>>;

export function aggregate(entries: readonly LogEntry[], phases: readonly Phase[], skewMs = 0): PhaseUsage {
  const out: PhaseUsage = new Map(phases.map((p) => [p.name, new Map()]));
  for (const e of entries) {
    if (e.kind !== "Completion" || typeof e.timestamp !== "number") continue;
    const phase = phaseOf(e.timestamp * 1000 + skewMs, phases);
    if (!phase) continue;
    const byFn = out.get(phase)!;
    const name = entryName(e);
    const t = byFn.get(name) ?? emptyTotals();
    const u = e.usageStats ?? {};
    t.calls += 1;
    if (e.error) t.errors += 1;
    if (e.cachedResult) t.cached += 1;
    t.readDocs += u.databaseReadDocuments ?? 0;
    t.readBytes += u.databaseIoReadBytes ?? u.databaseReadBytes ?? 0;
    t.writeDocs += u.databaseWriteDocuments ?? 0;
    t.writeBytes += u.databaseIoWriteBytes ?? u.databaseWriteBytes ?? 0;
    t.indexRows += u.databaseWriteIndexRows ?? 0;
    t.egressBytes += u.networkEgressBytes ?? 0;
    byFn.set(name, t);
  }
  return out;
}

export function sumPhase(byFn: Map<string, Totals> | undefined): Totals {
  const total = emptyTotals();
  for (const t of byFn?.values() ?? []) addTotals(total, t);
  return total;
}

export const perPlayer = (t: Totals, players: number): Totals => {
  const out = emptyTotals();
  for (const key of Object.keys(t) as (keyof Totals)[]) out[key] = t[key] / players;
  return out;
};

// ---------------------------------------------------------------------------
// Projection against the free tier.

/**
 * Convex free plan, from convex.dev/pricing (checked 2026-12-12). Calls and
 * database I/O are per month; **storage is a total that accumulates**, it does
 * not reset. The pricing page says "GB" without saying which: these are decimal
 * (1 GB = 10^9 B). If Convex means GiB (2^30 B) every I/O and storage
 * percentage here is up to 7% too high.
 */
export const FREE_TIER = { calls: 1_000_000, ioBytes: 1e9, storageBytes: 0.5e9 } as const;

/** The cost of one unit of play, per player, as measured. */
export type Cost = { calls: number; ioBytes: number };

export type Costs = {
  /** Once per account: the sign-up. */
  onboarding: Cost;
  /**
   * The measured cost of each session a player plays, in order: the launch sync,
   * the answers and a profile open. Index 0 is the account's first session (its
   * placement answers move no question's rating); the rest are rated sessions.
   * The cost grows with the player's history, because `userProgress` is read
   * and rewritten whole, so the sessions are kept apart instead of averaged.
   */
  sessions: Cost[];
  /** Storage per stored answer and per account, indexes included. */
  answerStorageBytes: number;
  accountStorageBytes: number;
};

export type Scenario = { name: string; appSessionsPerDay: number; accounts: number };

export type Projection = {
  scenario: Scenario;
  sessionsPerAccount: number;
  calls: number;
  ioBytes: number;
  /** Storage this month adds, and stays: it is cumulative. */
  storageBytes: number;
  /** Months until storage is full if every month adds this much and nothing is pruned. */
  storageMonthsToFull: number;
  pct: { calls: number; io: number; storage: number };
};

export const DEFAULT_ANSWERS_PER_SESSION = 20;
/** The done list stops growing here (`DONE_IDS_MAX`), and with it the rollup document: the cost of a session stops growing. */
export const HISTORY_CAP_ANSWERS = 2100;

/**
 * The cost of a player's k-th session (1-based). Measured sessions are used as
 * measured; later ones continue the straight line fitted through the rated
 * sessions (the second onwards), until the player has answered
 * `HISTORY_CAP_ANSWERS` and the rollup document stops growing.
 */
export function sessionCost(costs: Costs, k: number, answersPerSession = DEFAULT_ANSWERS_PER_SESSION): Cost {
  const measured = costs.sessions;
  if (k <= measured.length) return measured[k - 1]!;
  const rated = measured.slice(1);
  const last = measured.at(-1)!;
  const capSession = Math.ceil(HISTORY_CAP_ANSWERS / answersPerSession);
  if (rated.length < 2) return last;
  // Least squares of I/O against the session number, over the rated sessions.
  const n = rated.length;
  const xs = rated.map((_, i) => i + 2);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = rated.reduce((a, c) => a + c.ioBytes, 0) / n;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (rated[i]!.ioBytes - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  const at = (j: number) => my + slope * (Math.min(j, capSession) - mx);
  return { calls: rated.reduce((a, c) => a + c.calls, 0) / n, ioBytes: Math.max(last.ioBytes, at(k)) };
}

/**
 * A month of a scenario. Every account signs up in the month and plays an equal
 * share of the sessions, the k-th of its sessions costing `sessionCost(k)`; the
 * profile and the batches read and rewrite the player's rollup, so later
 * sessions are dearer. Storage is the accounts' fixed rows plus every answer
 * stored (no pruning).
 */
export function projectMonth(costs: Costs, scenario: Scenario, answersPerSession = DEFAULT_ANSWERS_PER_SESSION): Projection {
  const sessions = scenario.appSessionsPerDay * 30;
  const per = Math.max(1, sessions / scenario.accounts);
  const accounts = Math.min(scenario.accounts, sessions);
  let calls = 0;
  let io = 0;
  for (let k = 1; k <= Math.ceil(per); k++) {
    const share = Math.min(1, per - (k - 1));
    const c = sessionCost(costs, k, answersPerSession);
    calls += accounts * share * c.calls;
    io += accounts * share * c.ioBytes;
  }
  calls += accounts * costs.onboarding.calls;
  io += accounts * costs.onboarding.ioBytes;
  const storage = accounts * costs.accountStorageBytes + sessions * answersPerSession * costs.answerStorageBytes;
  return {
    scenario,
    sessionsPerAccount: per,
    calls,
    ioBytes: io,
    storageBytes: storage,
    storageMonthsToFull: FREE_TIER.storageBytes / storage,
    pct: {
      calls: (calls / FREE_TIER.calls) * 100,
      io: (io / FREE_TIER.ioBytes) * 100,
      storage: (storage / FREE_TIER.storageBytes) * 100,
    },
  };
}

/**
 * How many app sessions fill each meter, if the mix is `sessionsPerAccount`
 * sessions per account (the month's average cost per session, onboarding
 * included). Calls and I/O are sessions **a month**. Storage is **sessions in
 * all**: it accumulates, so this is the total the free tier holds, not a rate.
 */
export function capacity(costs: Costs, sessionsPerAccount: number, answersPerSession = DEFAULT_ANSWERS_PER_SESSION) {
  // One account's month, scaled: its sessions and its share of the fixed cost.
  const accounts = 1000;
  const p = projectMonth(costs, { name: "", appSessionsPerDay: (accounts * sessionsPerAccount) / 30, accounts }, answersPerSession);
  const sessions = accounts * sessionsPerAccount;
  return {
    calls: Math.floor((sessions * FREE_TIER.calls) / p.calls),
    io: Math.floor((sessions * FREE_TIER.ioBytes) / p.ioBytes),
    storage: Math.floor((sessions * FREE_TIER.storageBytes) / p.storageBytes),
  };
}

// ---------------------------------------------------------------------------
// Formatting.

export const kb = (bytes: number): string => (bytes / 1024).toFixed(1);
const fixed = (n: number, digits = 1): string => (Number.isInteger(n) ? String(n) : n.toFixed(digits));

export function formatPhaseTable(usage: PhaseUsage, players: number): string {
  const lines = [
    "| phase | function | calls | docs read | KB read | docs written | KB written | index rows | errors |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const [phase, byFn] of usage) {
    for (const [name, t] of [...byFn].sort((a, b) => ioBytes(b[1]) - ioBytes(a[1]))) {
      lines.push(
        `| ${phase} | ${name} | ${fixed(t.calls / players)} | ${fixed(t.readDocs / players)} | ${kb(t.readBytes / players)} | ${fixed(t.writeDocs / players)} | ${kb(t.writeBytes / players)} | ${fixed(t.indexRows / players)} | ${t.errors} |`,
      );
    }
  }
  return lines.join("\n");
}

export function formatProjection(p: Projection): string {
  const pct = (n: number): string => `${n.toFixed(n < 10 ? 1 : 0)}%`;
  return `| ${p.scenario.name} | ${p.scenario.appSessionsPerDay}/day, ${p.scenario.accounts} accounts | ${(p.calls / 1000).toFixed(0)}k (${pct(p.pct.calls)}) | ${(p.ioBytes / 1e6).toFixed(0)} MB (${pct(p.pct.io)}) | ${(p.storageBytes / 1e6).toFixed(0)} MB (${pct(p.pct.storage)}) |`;
}
