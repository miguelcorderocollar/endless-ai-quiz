import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ConvexRun, type PublishDeps, failureReason, main } from "../../../scripts/publish.mts";
import { Fail } from "../../../scripts/lib/cli.mts";
import { readContentBank, publishedOnly } from "./read";
import { question as bankQuestion } from "./checks/fixtures";
import { packBatches, toRow } from "./publishPlan";

const bankRows = publishedOnly(readContentBank().questions).map(toRow);

type Call = { fn: string; payload: unknown; target: string[] };
type SyncPayload = { commit?: string; questions: { questionId: string }[] };

/** A fake Convex CLI over an in-memory "remote" list. Never spawns anything. */
function fakeConvex(remote: unknown[] = [], over: Partial<Record<string, (payload: SyncPayload) => string>> = {}) {
  const calls: Call[] = [];
  const convexRun: ConvexRun = (fn, payload, target) => {
    calls.push({ fn, payload, target });
    const p = payload as SyncPayload;
    if (over[fn]) return over[fn]!(p);
    if (fn === "questions:publishedList") return JSON.stringify(remote);
    if (fn === "questions:sync") return JSON.stringify({ inserted: p.questions.length, updated: 0, unchanged: 0 });
    if (fn === "questions:prune") return JSON.stringify({ archived: 0 });
    // An older deploy has no `keysDrift`: the script treats the throw as "cannot say".
    if (fn === "questions:keysDrift") return JSON.stringify({ missingOrStale: 0, extra: 0 });
    throw new Error(`unexpected ${fn}`);
  };
  return { calls, convexRun, writes: () => calls.filter((c) => !["questions:publishedList", "questions:keysDrift"].includes(c.fn)) };
}

describe("publish main", () => {
  let log: string[];
  const deps = (over: Partial<PublishDeps> = {}): Partial<PublishDeps> => ({
    git: () => ({ sha: "abc1234", dirty: [] }),
    confirm: vi.fn().mockResolvedValue(true),
    log: (l) => void log.push(l),
    ...over,
  });
  beforeEach(() => {
    log = [];
  });
  afterEach(() => vi.restoreAllMocks());

  it("does nothing, and asks nothing, when the target already matches", async () => {
    const f = fakeConvex(bankRows);
    const confirm = vi.fn();
    expect(await main(["--prod"], deps({ convexRun: f.convexRun, confirm, git: () => ({ sha: "x", dirty: ["M a"] }) }))).toBe(0);
    expect(f.writes()).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
    expect(log.join("\n")).toContain("already current on prod");
  });

  describe("grading keys (#239)", () => {
    it("does not take the fast path while the target's keys are missing, even when no question changed", async () => {
      const f = fakeConvex(bankRows, {
        "questions:keysDrift": () => JSON.stringify({ missingOrStale: 3, extra: 0 }),
        "questions:sync": (p) => JSON.stringify({ inserted: 0, updated: 0, unchanged: p.questions.length, keysWritten: p.questions.length }),
        "questions:prune": () => JSON.stringify({ archived: 0, keysArchived: 0 }),
      });
      expect(await main([], deps({ convexRun: f.convexRun }))).toBe(0);
      expect(f.calls.some((c) => c.fn === "questions:sync")).toBe(true);
      expect(f.calls.at(-1)).toMatchObject({ fn: "questions:prune" });
      expect(log.join("\n")).toContain("no question changes, 3 grading key(s) to fill");
      expect(log.at(-1)).toMatch(/^synced dev: \+0 ~0 -0 =\d+ \(\d+ published; grading keys \+\d+ -0\)/);
    });

    it("keeps the fast path on a target that has no keysDrift yet, as before", async () => {
      const f = fakeConvex(bankRows, {
        "questions:keysDrift": () => { throw new Error("Could not find public function for 'questions:keysDrift'"); },
      });
      expect(await main(["--prod"], deps({ convexRun: f.convexRun }))).toBe(0);
      expect(f.writes()).toEqual([]);
      expect(log.join("\n")).toContain("already current on prod");
    });

    it("reads a sync reply from a deploy that does not report keys", async () => {
      const f = fakeConvex([], { "questions:prune": () => JSON.stringify({ archived: 0 }) });
      expect(await main([], deps({ convexRun: f.convexRun }))).toBe(0);
      expect(log.at(-1)).not.toContain("grading keys");
    });
  });

  it("syncs in size-packed batches, then prunes, and records the commit", async () => {
    const f = fakeConvex([]);
    expect(await main([], deps({ convexRun: f.convexRun }))).toBe(0);
    const syncs = f.calls.filter((c) => c.fn === "questions:sync").map((c) => ({ ...c, payload: c.payload as SyncPayload }));
    expect(syncs).toHaveLength(packBatches(bankRows).length);
    expect(syncs.length).toBeLessThan(bankRows.length / 25);
    expect(syncs.flatMap((c) => c.payload.questions.map((q) => q.questionId))).toEqual(bankRows.map((r) => r.questionId));
    expect(new Set(syncs.map((c) => c.payload.commit))).toEqual(new Set(["abc1234"]));
    expect(f.calls.at(-1)).toMatchObject({ fn: "questions:prune", target: [] });
    expect(log.at(-1)).toMatch(/^synced dev: \+\d+ ~0 -0 =0 .* at abc1234\.$/);
  });

  describe("a dirty tree", () => {
    const dirty = ["M convex/questions.ts", "?? content/questions/new.json"];

    it("is refused for --prod without --force, naming the files, and writes nothing", async () => {
      const f = fakeConvex([]);
      const run = () => main(["--prod", "--yes"], deps({ convexRun: f.convexRun, git: () => ({ sha: "abc1234", dirty }) }));
      await expect(run()).rejects.toThrow(Fail);
      await expect(run()).rejects.toThrow(/production from a dirty tree[\s\S]*M convex\/questions\.ts[\s\S]*\?\? content\/questions\/new\.json[\s\S]*abc1234-dirty/);
      expect(f.writes()).toEqual([]);
    });

    it("publishes to production with --force, recording <sha>-dirty", async () => {
      const f = fakeConvex([]);
      await main(["--prod", "--yes", "--force"], deps({ convexRun: f.convexRun, git: () => ({ sha: "abc1234", dirty }) }));
      const syncs = f.calls.filter((c) => c.fn === "questions:sync");
      expect(new Set(syncs.map((c) => (c.payload as SyncPayload).commit))).toEqual(new Set(["abc1234-dirty"]));
      expect(log.at(-1)).toContain("at abc1234-dirty");
    });

    it("only warns for dev, lists the files, and records <sha>-dirty without --force", async () => {
      const f = fakeConvex([]);
      expect(await main([], deps({ convexRun: f.convexRun, git: () => ({ sha: "abc1234", dirty }) }))).toBe(0);
      const syncs = f.calls.filter((c) => c.fn === "questions:sync");
      expect(syncs.length).toBeGreaterThan(0);
      expect(new Set(syncs.map((c) => (c.payload as SyncPayload).commit))).toEqual(new Set(["abc1234-dirty"]));
      const warning = log.find((l) => l.startsWith("warning: publishing from a dirty tree"));
      expect(warning).toContain("recorded as abc1234-dirty");
      expect(warning).toContain("?? content/questions/new.json");
    });

    it("is not mentioned when the target already matches", async () => {
      const f = fakeConvex(bankRows);
      await main(["--prod"], deps({ convexRun: f.convexRun, git: () => ({ sha: "x", dirty }) }));
      expect(log.some((l) => l.includes("dirty"))).toBe(false);
    });
  });

  it("publishes without a commit label outside a git checkout", async () => {
    const f = fakeConvex([]);
    await main([], deps({ convexRun: f.convexRun, git: () => null }));
    expect((f.calls.find((c) => c.fn === "questions:sync")!.payload as SyncPayload).commit).toBeUndefined();
  });

  describe("--prod", () => {
    it("asks first, showing the target and the diff, and writes nothing when declined", async () => {
      const f = fakeConvex(bankRows.slice(1));
      const confirm = vi.fn().mockResolvedValue(false);
      await expect(main(["--prod"], deps({ convexRun: f.convexRun, confirm }))).rejects.toThrow("publish cancelled, nothing written.");
      expect(confirm).toHaveBeenCalledOnce();
      expect(confirm.mock.calls[0]![0]).toMatch(/PRODUCTION \(moonlit-blackbird-812\): \+1 ~0 -0, commit abc1234/);
      expect(f.writes()).toEqual([]);
    });

    it("writes to prod, with --prod on every call, once confirmed", async () => {
      const f = fakeConvex(bankRows.slice(1));
      expect(await main(["--prod"], deps({ convexRun: f.convexRun }))).toBe(0);
      expect(f.writes().length).toBeGreaterThan(0);
      expect(f.calls.every((c) => c.target.join() === "--prod")).toBe(true);
    });

    it("skips the prompt with --yes", async () => {
      const f = fakeConvex(bankRows.slice(1));
      const confirm = vi.fn();
      await main(["--prod", "--yes"], deps({ convexRun: f.convexRun, confirm }));
      expect(confirm).not.toHaveBeenCalled();
      expect(f.writes().length).toBeGreaterThan(0);
    });

    it("does not prompt for dev", async () => {
      const confirm = vi.fn();
      await main([], deps({ convexRun: fakeConvex([]).convexRun, confirm }));
      expect(confirm).not.toHaveBeenCalled();
    });

    it("refuses a non-interactive run without --yes (the real prompt needs a terminal)", async () => {
      const tty = process.stdin.isTTY;
      process.stdin.isTTY = false as never;
      try {
        await expect(main(["--prod"], { convexRun: fakeConvex(bankRows.slice(1)).convexRun, git: () => ({ sha: "x", dirty: [] }), log: () => {} })).rejects.toThrow(
          "Pass --yes",
        );
      } finally {
        process.stdin.isTTY = tty;
      }
    });
  });

  describe("a failure part-way", () => {
    it("says how far it got, that prune has not run, and that re-running resumes", async () => {
      let n = 0;
      const f = fakeConvex([], {
        "questions:sync": (p) => {
          if (++n === 2) throw new Error("Command failed: npx convex run\nConvex timed out");
          return JSON.stringify({ inserted: p.questions.length, updated: 0, unchanged: 0 });
        },
      });
      const batches = packBatches(bankRows);
      const err = await main([], deps({ convexRun: f.convexRun })).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Fail);
      const msg = (err as Error).message;
      expect(msg).toContain(`publish FAILED on dev at batch 2 of ${batches.length}`);
      expect(msg).toContain(`(rows ${batches[0]!.length + 1}-${batches[0]!.length + batches[1]!.length} of ${bankRows.length})`);
      expect(msg).toContain(`Done before it: ${batches[0]!.length} rows (+${batches[0]!.length} ~0 =0)`);
      expect(msg).toContain("prune has not run");
      expect(msg).toContain("re-run the same command");
      expect(f.calls.some((c) => c.fn === "questions:prune")).toBe(false);
    });

    it("shows the backend's reason from stderr, not the command line with the payload", async () => {
      // The shape execFileSync really throws: the message is the command line, stderr has the reason.
      const real = (fn: string) =>
        Object.assign(new Error(`Command failed: npx convex run ${fn} ${"x".repeat(64_000)} --prod`), {
          status: 1,
          stderr: "✖ Failed to run function \"questions:sync\":\nError: [Request ID: abc] Server Error\nUncaught ConvexError: sync refused, nothing written:\nlab-0001: answer is not one of the options\n\n",
        });
      const f = fakeConvex([], { "questions:sync": () => { throw real("questions:sync"); } });
      const err = (await main([], deps({ convexRun: f.convexRun })).catch((e: Error) => e)) as Error;
      expect(err.message).toContain("sync refused, nothing written:");
      expect(err.message).toContain("lab-0001: answer is not one of the options");
      expect(err.message).not.toContain("xxxxxxxx");
      expect(err.message.length).toBeLessThan(2000);
      const pruneFail = fakeConvex([], { "questions:prune": () => { throw real("questions:prune"); } });
      const pruneErr = (await main([], deps({ convexRun: pruneFail.convexRun })).catch((e: Error) => e)) as Error;
      expect(pruneErr.message).toContain("in prune:");
      expect(pruneErr.message).toContain("lab-0001: answer is not one of the options");
      expect(pruneErr.message).not.toContain("xxxxxxxx");
    });

    it("says only the archiving is missing when prune fails", async () => {
      const f = fakeConvex([], { "questions:prune": () => { throw new Error("boom"); } });
      const err = await main([], deps({ convexRun: f.convexRun })).catch((e: Error) => e);
      expect((err as Error).message).toContain("in prune: boom");
      expect((err as Error).message).toContain("only the archiving of removed questions is missing");
    });

    it("surfaces the sync invariants of the backend as the failure reason", async () => {
      const f = fakeConvex([], { "questions:sync": () => { throw new Error("sync refused, nothing written:\nlab-0001: answer is not one of the options"); } });
      await expect(main([], deps({ convexRun: f.convexRun }))).rejects.toThrow("sync refused, nothing written:");
    });
  });

  it("refuses a published id used twice before writing anything, even when the rows would land in different batches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "quiz-publish-dup-"));
    const prev = process.cwd();
    try {
      const rows = Array.from({ length: 3 }, (_, i) => ({
        ...bankQuestion(),
        id: i === 2 ? "lab-0001" : `lab-000${i + 1}`,
        text: `Which lab number ${i} released a model in March 2023?`,
      }));
      mkdirSync(join(dir, "content", "questions"), { recursive: true });
      writeFileSync(join(dir, "content", "questions", "a.json"), JSON.stringify(rows));
      const f = fakeConvex([]);
      process.chdir(dir);
      vi.resetModules();
      const fresh = await import("../../../scripts/publish.mts");
      await expect(fresh.main([], deps({ convexRun: f.convexRun }))).rejects.toThrow(/1 published id\(s\) appear more than once:\n {2}lab-0001/);
      expect(f.calls).toEqual([]);
    } finally {
      process.chdir(prev);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("still syncs when the target's list cannot be read, since sync's own diff guards it", async () => {
    const f = fakeConvex([], { "questions:publishedList": () => "not json" });
    await main([], deps({ convexRun: f.convexRun }));
    expect(f.calls.some((c) => c.fn === "questions:sync")).toBe(true);
    expect(log.join("\n")).toContain("diff unknown");
  });

  it("--check needs a read target and never calls the CLI", async () => {
    const f = fakeConvex([]);
    const saved = process.env.CONVEX_CHECK_URL;
    delete process.env.CONVEX_CHECK_URL;
    try {
      await expect(main(["--check"], deps({ convexRun: f.convexRun }))).rejects.toThrow("--check needs --prod or CONVEX_CHECK_URL");
    } finally {
      if (saved !== undefined) process.env.CONVEX_CHECK_URL = saved;
    }
    expect(f.calls).toEqual([]);
  });

  it("rejects an unknown flag", async () => {
    await expect(main(["--prdo"], deps())).rejects.toThrow("usage: publish");
  });
});

describe("failureReason", () => {
  it("prefers the tail of stderr, at most 8 lines", () => {
    const stderr = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
    const reason = failureReason(Object.assign(new Error("Command failed: x"), { stderr }));
    expect(reason.split("\n")).toHaveLength(8);
    expect(reason).toContain("line 11");
    expect(reason).not.toContain("line 3");
  });

  it("accepts a Buffer stderr", () => {
    expect(failureReason(Object.assign(new Error("Command failed: x"), { stderr: Buffer.from("boom\n") }))).toBe("boom");
  });

  it("falls back to the first line of an ordinary error, but never echoes a bare command line", () => {
    expect(failureReason(new Error("network down\nmore"))).toBe("network down");
    expect(failureReason(new Error(`Command failed: npx convex run questions:sync ${"x".repeat(5000)}`))).toContain("printed no error");
    expect(failureReason("odd")).toBe("odd");
  });
});
