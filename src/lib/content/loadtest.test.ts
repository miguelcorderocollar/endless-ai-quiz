import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in deployment: it records what a player calls and answers like the real one does. */
const backend = vi.hoisted(() => ({
  urls: [] as string[],
  calls: [] as { as: string; fn: string }[],
  accounts: new Set<string>(),
  live: new Set<string>(),
  signUps: 0,
  signUpsNow: 0,
  signUpsMax: 0,
  failSignUpAfter: -1,
  deleted: [] as string[],
  /** Answers each account has recorded, as the server's `userStats` would say. */
  recorded: new Map<string, number>(),
  batchSizes: [] as number[],
  reject: false,
  failNext: 0,
  failDelete: false,
}));

vi.mock("convex/browser", async () => {
  const { getFunctionName: nameOf } = await import("convex/server");
  return {
    ConvexHttpClient: class {
      as = "";
      constructor(url: string) {
        backend.urls.push(url);
      }
      setAuth(token: string) {
        this.as = token;
      }
      private note(ref: never) {
        const fn = nameOf(ref);
        backend.calls.push({ as: this.as, fn });
        return fn;
      }
      async action(ref: never, args: { params: { email: string; flow: string } }) {
        this.note(ref);
        const { email, flow } = args.params;
        if (flow === "signUp") {
          if (backend.failSignUpAfter >= 0 && backend.signUps >= backend.failSignUpAfter) throw new Error("sign-up exploded");
          backend.signUps++;
          backend.signUpsNow++;
          backend.signUpsMax = Math.max(backend.signUpsMax, backend.signUpsNow);
          await new Promise((resolve) => setTimeout(resolve, 1));
          backend.signUpsNow--;
          backend.accounts.add(email);
          backend.live.add(email);
        } else if (!backend.live.has(email)) {
          throw new Error("[Request ID: x] Server Error: InvalidAccountId");
        }
        return { tokens: { token: email } };
      }
      async mutation(ref: never, args: { items?: { eventId: string }[] }) {
        const fn = this.note(ref);
        if (fn === "answers:submitBatch") {
          const items = args.items ?? [];
          backend.batchSizes.push(items.length);
          if (backend.failNext > 0) {
            backend.failNext--;
            throw new Error('{"code":"OptimisticConcurrencyControlFailure"}');
          }
          const results = items.map((i) =>
            backend.reject
              ? { status: "rejected", eventId: i.eventId, reason: "unknown_question" }
              : { status: "recorded", eventId: i.eventId },
          );
          const recorded = (backend.recorded.get(this.as) ?? 0) + results.filter((r) => r.status === "recorded").length;
          backend.recorded.set(this.as, recorded);
          return { results, rating: 1000, serverAnswered: recorded };
        }
        if (fn === "users:deleteAccount") {
          if (backend.failDelete) throw new Error("database is on fire");
          backend.deleted.push(this.as);
          backend.live.delete(this.as);
        }
        return fn === "users:claimProgress" ? { seeded: false } : { ok: true };
      }
      async query(ref: never) {
        const fn = this.note(ref);
        if (fn === "stats:distribution") return { count: 7 };
        if (fn === "answers:myStats") {
          // No stats row until the first answer, as on the server.
          const count = backend.recorded.get(this.as);
          return count === undefined ? null : { answered: count, serverAnswered: count };
        }
        return [];
      }
    },
  };
});

import { main, resolveTarget } from "../../../scripts/loadtest.mts";
import { Fail, UsageError } from "../../../scripts/lib/cli.mts";
import { DEV_URL, PROD_URL } from "../../../scripts/lib/deployments.mts";
import {
  type Costs,
  aggregate,
  capacity,
  parseLogLines,
  phaseOf,
  projectMonth,
  sessionCost,
} from "../../../scripts/lib/loadtestUsage.mts";

const quiet = () => {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.join(" ")));
  vi.spyOn(console, "error").mockImplementation(() => {});
  return lines;
};

beforeEach(() => {
  backend.urls.length = 0;
  backend.calls.length = 0;
  backend.accounts.clear();
  backend.live.clear();
  backend.signUps = 0;
  backend.signUpsNow = 0;
  backend.signUpsMax = 0;
  backend.failSignUpAfter = -1;
  backend.deleted.length = 0;
  backend.recorded.clear();
  backend.batchSizes.length = 0;
  backend.reject = false;
  backend.failNext = 0;
  backend.failDelete = false;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the dev-only guard", () => {
  it.each([
    PROD_URL,
    "https://moonlit-blackbird-812.convex.site",
    "HTTPS://Moonlit-Blackbird-812.convex.cloud/",
    "moonlit-blackbird-812.convex.cloud",
  ])("refuses production at %s through main(argv), before it builds a client", async (url) => {
    quiet();
    const run = main(["--url", url]);
    await expect(run).rejects.toThrow(Fail);
    await expect(run).rejects.toThrow(/production deployment \(moonlit-blackbird-812\)/);
    expect(backend.urls).toEqual([]);
  });

  it("refuses a production CONVEX_URL from the environment", async () => {
    vi.stubEnv("CONVEX_URL", PROD_URL);
    await expect(main(["--players", "1"])).rejects.toThrow("production deployment");
    expect(backend.urls).toEqual([]);
  });

  it("has no flag that lets production through", async () => {
    await expect(main(["--url", PROD_URL, "--allow-prod"])).rejects.toThrow(UsageError);
  });

  it("refuses a deployment it does not know, even if it is not production by name", async () => {
    for (const url of ["https://other-name-123.convex.cloud", "https://convex.example.com", "https://careful-salmon-552.convex.cloud.evil.test"]) {
      expect(() => resolveTarget(url)).toThrow(/only the dev deployment/);
    }
  });

  it("accepts dev and a local backend", () => {
    for (const url of [DEV_URL, "https://careful-salmon-552.convex.site", "http://127.0.0.1:3210", "http://localhost:3210"]) {
      expect(resolveTarget(url)).toBe(url);
    }
  });

  it("refuses more players than the free tier can take", async () => {
    await expect(main(["--players", "51"])).rejects.toThrow(/more than 50/);
  });
});

describe("a run", () => {
  const dir = () => mkdtempSync(join(tmpdir(), "loadtest-"));
  // A CONVEX_URL in the developer's shell must not decide where a test run goes.
  beforeEach(() => vi.stubEnv("CONVEX_URL", ""));

  it("plays each player through sign-up, batched sessions and a profile open, then deletes them", async () => {
    const lines = quiet();
    const out = join(dir(), "run.json");
    expect(await main(["--players", "3", "--sessions", "2", "--gap-ms", "1", "--seed", "7", "--out", out])).toBe(0);

    const report = JSON.parse(readFileSync(out, "utf8"));
    expect(report.emails).toHaveLength(3);
    expect(report.emails.every((e: string) => /^loadtest-[a-z0-9]+-\d+@example\.invalid$/.test(e))).toBe(true);
    expect(report.phases.map((p: { name: string }) => p.name)).toEqual(["signup", "s1-launch", "s1-play", "s1-profile", "s2-launch", "s2-play", "s2-profile"]);

    // 20 answers go as one batch of the outbox's size, SUBMIT_BATCH_MAX (#239).
    expect(backend.batchSizes).toEqual(Array(6).fill(20));
    expect(report.batchSize).toBe(25);
    expect(report.clientCalls["s1-play"]).toEqual({ "answers:submitBatch": 3 });
    // The first launch has no stats, and the second is the first to know a count: both read the list.
    expect(report.clientCalls["s1-launch"]?.["progress:doneIds"]).toBe(3);
    expect(report.clientCalls["s2-launch"]).toEqual({
      "users:ensureProfile": 3, "users:me": 3, "users:claimProgress": 3, "answers:myStats": 3, "progress:doneIds": 3,
    });
    expect(report.clientCalls["s2-profile"]).toEqual({
      "users:me": 3, "answers:myStats": 3, "progress:profile": 3, "stats:distribution": 3,
    });
    expect(report.outcomes).toEqual({ recorded: 120 });
    expect(report.population).toBe(7);

    // Every account made is deleted through the account-deletion path.
    expect([...backend.accounts].sort()).toEqual([...report.emails].sort());
    expect([...backend.deleted].sort()).toEqual([...report.emails].sort());
    expect(report.cleanedUp).toBe(true);
    expect(backend.urls.every((u) => u === DEV_URL)).toBe(true);
    expect(lines.join("\n")).toContain("deleted 3 of 3 accounts");
  });

  it("skips the done-list read at launch once the count it matches is known, as the app does (#239)", async () => {
    quiet();
    const out = join(dir(), "run.json");
    await main(["--players", "2", "--sessions", "4", "--gap-ms", "0", "--out", out]);
    const { clientCalls } = JSON.parse(readFileSync(out, "utf8"));
    expect(clientCalls["s1-launch"]["progress:doneIds"]).toBe(2);
    expect(clientCalls["s2-launch"]["progress:doneIds"]).toBe(2);
    // From the third launch the player's own answers have kept the count current.
    for (const phase of ["s3-launch", "s4-launch"]) {
      expect(clientCalls[phase]["progress:doneIds"]).toBeUndefined();
      expect(clientCalls[phase]["answers:myStats"]).toBe(2);
    }
  });

  it("signs players up one at a time, whatever the concurrency (signUpGlobal, #239)", async () => {
    quiet();
    await main(["--players", "6", "--sessions", "1", "--answers", "5", "--concurrency", "5", "--gap-ms", "0"]);
    expect(backend.signUps).toBe(6);
    expect(backend.signUpsMax).toBe(1);
  });

  it("caps a batch at what the server accepts", async () => {
    quiet();
    await main(["--players", "1", "--sessions", "1", "--answers", "30", "--batch-size", "99", "--gap-ms", "0"]);
    expect(backend.batchSizes).toEqual([25, 5]);
  });

  it("keeps the accounts on --keep and deletes them later from the run file", async () => {
    const lines = quiet();
    const out = join(dir(), "run.json");
    await main(["--players", "2", "--sessions", "1", "--gap-ms", "0", "--keep", "--out", out]);
    expect(backend.deleted).toEqual([]);
    expect(lines.join("\n")).toContain(`--cleanup ${out}`);

    expect(await main(["--cleanup", out])).toBe(0);
    expect(backend.deleted.sort()).toEqual([...backend.accounts].sort());
    expect(JSON.parse(readFileSync(out, "utf8")).cleanedUp).toBe(true);
  });

  it("retries a batch the server turned away, as the outbox does, and counts it", async () => {
    quiet();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      backend.failNext = 2;
      const out = join(dir(), "run.json");
      let done = false;
      const run = main(["--players", "1", "--sessions", "1", "--gap-ms", "0", "--out", out]).finally(() => {
        done = true;
      });
      // The retry pauses are timers: step the clock until the run is over.
      while (!done) await vi.advanceTimersByTimeAsync(500);
      await run;
      const report = JSON.parse(readFileSync(out, "utf8"));
      expect(report.outcomes).toEqual({ failed_occ: 2, recorded: 20 });
      expect(report.clientCalls["s1-play"]["answers:submitBatch"]).toBe(3); // one batch of 20, sent three times
    } finally {
      vi.useRealTimers();
    }
  });

  describe("when a run stops early", () => {
    it("keeps the accounts, writes the run file with only the sign-ups that worked, and says how to clean up", async () => {
      const lines = quiet();
      backend.failSignUpAfter = 2;
      const out = join(dir(), "run.json");
      await expect(main(["--players", "4", "--sessions", "1", "--gap-ms", "0", "--concurrency", "1", "--out", out])).rejects.toThrow("sign-up exploded");

      const report = JSON.parse(readFileSync(out, "utf8"));
      expect(report.emails).toHaveLength(2);
      expect([...backend.live].sort()).toEqual([...report.emails].sort());
      expect(backend.deleted).toEqual([]);
      const text = lines.join("\n");
      expect(text).toContain(`accounts kept. Delete them with: npx tsx scripts/loadtest.mts --cleanup ${out}`);
      expect(text).toContain("stopped early");

      // --cleanup deletes what was made, and the run can be cleaned a second time.
      expect(await main(["--cleanup", out])).toBe(0);
      expect(backend.live.size).toBe(0);
      expect(await main(["--cleanup", out])).toBe(0);
      expect(backend.deleted).toHaveLength(2);
    });

    it("treats an account that is not there as already clean, and a failed delete as not", async () => {
      const lines = quiet();
      const file = join(dir(), "run.json");
      writeFileSync(file, JSON.stringify({ emails: ["loadtest-gone-1@example.invalid"], cleanedUp: false }));
      expect(await main(["--cleanup", file])).toBe(0);
      expect(lines.join("\n")).toContain("deleted 1 of 1 accounts");

      backend.live.add("loadtest-stuck-1@example.invalid");
      const sticky = join(dir(), "stuck.json");
      writeFileSync(sticky, JSON.stringify({ emails: ["loadtest-stuck-1@example.invalid"], cleanedUp: false }));
      backend.failDelete = true;
      expect(await main(["--cleanup", sticky])).toBe(1);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("database is on fire"));
      expect(backend.live.has("loadtest-stuck-1@example.invalid")).toBe(true);
    });

    it("does not let an unwritable run file hide the error that ended the run", async () => {
      const lines = quiet();
      backend.failSignUpAfter = 0;
      const out = join(dir(), "no-such-dir", "run.json");
      await expect(main(["--players", "1", "--sessions", "1", "--gap-ms", "0", "--out", out])).rejects.toThrow("sign-up exploded");
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("could not write"));
      expect(lines.join("\n")).toContain("seed:cleanupSeed");
    });
  });

  it("says so when answers were not recorded", async () => {
    quiet();
    backend.reject = true;
    await main(["--players", "1", "--sessions", "1", "--gap-ms", "0"]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("not recorded"));
  });
});

const entry = (identifier: string, at: number, usage: Record<string, number> = {}, extra: object = {}) =>
  JSON.stringify({
    kind: "Completion", udfType: "Mutation", componentPath: null, identifier, timestamp: at / 1000,
    cachedResult: false, error: null, usageStats: usage, ...extra,
  });

describe("reading the log stream", () => {
  it("skips the CLI banner and a truncated line", () => {
    const text = ["Watching logs for dev deployment x...", entry("a:b", 1), '{"kind":"Compl'].join("\n");
    expect(parseLogLines(text)).toHaveLength(1);
  });

  it("splits phases in the middle of the idle gap and ignores what is outside the run", () => {
    const phases = [
      { name: "a", startMs: 1000, endMs: 2000 },
      { name: "b", startMs: 6000, endMs: 7000 },
    ];
    expect(phaseOf(100, phases)).toBeNull();
    expect(phaseOf(1500, phases)).toBe("a");
    expect(phaseOf(3900, phases)).toBe("a");
    expect(phaseOf(4100, phases)).toBe("b");
    expect(phaseOf(8900, phases)).toBe("b");
    expect(phaseOf(9100, phases)).toBeNull();
  });

  it("totals documents, bytes and index rows per phase and function, components apart", () => {
    const phases = [{ name: "play", startMs: 1000, endMs: 5000 }];
    const usage = aggregate(
      [
        ...parseLogLines(
          [
            entry("answers:submitBatch", 2000, {
              databaseReadDocuments: 10, databaseIoReadBytes: 4000, databaseWriteDocuments: 12, databaseIoWriteBytes: 6000, databaseWriteIndexRows: 40,
            }),
            entry("answers:submitBatch", 3000, { databaseReadDocuments: 5, databaseIoReadBytes: 1000 }, { error: "boom" }),
            entry("lib:limit", 2100, { databaseReadDocuments: 1, databaseIoReadBytes: 100 }, { componentPath: "rateLimiter" }),
            entry("answers:submitBatch", 90_000, { databaseReadDocuments: 99 }),
          ].join("\n"),
        ),
        { kind: "Progress", timestamp: 2.5 },
      ],
      phases,
    );
    const fns = usage.get("play")!;
    expect(fns.get("answers:submitBatch")).toMatchObject({ calls: 2, errors: 1, readDocs: 15, readBytes: 5000, writeDocs: 12, writeBytes: 6000, indexRows: 40 });
    expect(fns.get("rateLimiter/lib:limit")).toMatchObject({ calls: 1, readDocs: 1 });
    expect(fns.size).toBe(2);
  });
});

describe("projecting a month", () => {
  const costs: Costs = {
    onboarding: { calls: 10, ioBytes: 50_000 },
    sessions: [{ calls: 12, ioBytes: 60_000 }, { calls: 14, ioBytes: 100_000 }, { calls: 14, ioBytes: 120_000 }],
    answerStorageBytes: 600,
    accountStorageBytes: 3000,
  };

  it("uses the measured sessions, then continues the line through the rated ones", () => {
    expect(sessionCost(costs, 1)).toEqual({ calls: 12, ioBytes: 60_000 });
    expect(sessionCost(costs, 3)).toEqual({ calls: 14, ioBytes: 120_000 });
    // Two rated sessions, 20 KB apart: the fourth is 20 KB above the third.
    expect(sessionCost(costs, 4)).toEqual({ calls: 14, ioBytes: 140_000 });
  });

  it("stops growing once the rollup is full", () => {
    const far = sessionCost(costs, 105);
    expect(sessionCost(costs, 500)).toEqual(far);
  });

  it("charges each account sign-up plus its share of the month's sessions", () => {
    const p = projectMonth(costs, { name: "x", appSessionsPerDay: 10, accounts: 100 });
    // 300 sessions over 100 accounts: three each, all measured.
    expect(p.sessionsPerAccount).toBe(3);
    expect(p.calls).toBe(100 * (10 + 12 + 14 + 14));
    expect(p.ioBytes).toBe(100 * (50_000 + 60_000 + 100_000 + 120_000));
    expect(p.storageBytes).toBe(100 * 3000 + 300 * 20 * 600);
    expect(p.pct.calls).toBeCloseTo((p.calls / 1_000_000) * 100);
  });

  it("gives a fractional session count its fractional share", () => {
    const p = projectMonth(costs, { name: "x", appSessionsPerDay: 5, accounts: 100 });
    expect(p.sessionsPerAccount).toBe(1.5);
    expect(p.calls).toBe(100 * 10 + 100 * 12 + 100 * 0.5 * 14);
  });

  it("reports the capacity of each meter for a mix of sessions per account", () => {
    const cap = capacity(costs, 3);
    expect(cap.calls).toBeCloseTo(1_000_000 / ((10 + 12 + 14 + 14) / 3), -1);
    expect(cap.io).toBeLessThan(cap.calls);
  });
});

describe("--analyze", () => {
  it("prints the per-player table and the projection from a run and a log", async () => {
    const lines = quiet();
    const dir = mkdtempSync(join(tmpdir(), "loadtest-"));
    const t0 = 1_700_000_000_000;
    const run = {
      runId: "x", url: DEV_URL, startedAt: "", players: 2, sessions: 2, answersPerSession: 20, batchSize: 10,
      phases: [
        { name: "signup", startMs: t0, endMs: t0 + 1000 },
        { name: "s1-launch", startMs: t0 + 5000, endMs: t0 + 6000 },
        { name: "s1-play", startMs: t0 + 10_000, endMs: t0 + 11_000 },
        { name: "s1-profile", startMs: t0 + 15_000, endMs: t0 + 16_000 },
        { name: "s2-launch", startMs: t0 + 20_000, endMs: t0 + 21_000 },
        { name: "s2-play", startMs: t0 + 25_000, endMs: t0 + 26_000 },
        { name: "s2-profile", startMs: t0 + 30_000, endMs: t0 + 31_000 },
      ],
      emails: [], clientCalls: { signup: { "auth:signIn": 2 } }, outcomes: { recorded: 80 }, population: 4, cleanedUp: true,
    };
    const log = [
      entry("auth:store", t0 + 500, { databaseReadDocuments: 2, databaseIoReadBytes: 1000 }),
      entry("users:me", t0 + 5500, { databaseReadDocuments: 1, databaseIoReadBytes: 200 }),
      entry("answers:submitBatch", t0 + 10_500, { databaseIoReadBytes: 8000, databaseIoWriteBytes: 4000 }),
      entry("progress:profile", t0 + 15_500, { databaseReadDocuments: 1, databaseIoReadBytes: 3000 }),
      entry("answers:submitBatch", t0 + 25_500, { databaseIoReadBytes: 16_000, databaseIoWriteBytes: 8000 }),
    ].join("\n");
    writeFileSync(join(dir, "run.json"), JSON.stringify(run));
    writeFileSync(join(dir, "logs.jsonl"), log);

    const args = ["--analyze", join(dir, "logs.jsonl"), "--run", join(dir, "run.json")];
    expect(await main([...args, "--answer-bytes", "600", "--account-bytes", "3000"])).toBe(0);
    const text = lines.join("\n");
    expect(text).toContain("| signup | auth:store | 0.5 |");
    // Per player: session 1 is 12 KB + 0.2 KB + 3 KB, over 2 players.
    expect(text).toContain("| session 1 (answers 1-20) | 1.5 | 7.4 |");
    expect(text).toContain("| session 2 (answers 21-40) | 0.5 | 11.7 |");
    expect(text).toContain("| Normal |");
    expect(text).toContain("| Viral |");
    expect(text).toContain("capacity at 10 sessions per account");
    // Storage accumulates: the table says what a month adds, and the lines under it what that does over time.
    expect(text).toContain("storage added |");
    expect(text).toMatch(/Normal storage, nothing pruned: \d+% after month 2, full after [\d.]+ months/);
    expect(text).toContain("storage holds");

    lines.length = 0;
    expect(await main(args)).toBe(0);
    expect(lines.join("\n")).toContain("Pass --answer-bytes");
  });

  it("needs the run file, and refuses production before reading either", async () => {
    await expect(main(["--analyze", "x.jsonl"])).rejects.toThrow("--run");
    await expect(main(["--analyze", "x.jsonl", "--run", "y.json", "--url", PROD_URL])).rejects.toThrow("production");
  });
});
