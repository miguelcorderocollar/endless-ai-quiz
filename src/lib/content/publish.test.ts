import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ConvexRun, type PublishDeps, main } from "../../../scripts/publish.mts";
import { Fail } from "../../../scripts/lib/cli.mts";
import { readContentBank, publishedOnly } from "./read";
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
    throw new Error(`unexpected ${fn}`);
  };
  return { calls, convexRun, writes: () => calls.filter((c) => c.fn !== "questions:publishedList") };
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

  it("refuses a dirty tree without --force, naming the files, and writes nothing", async () => {
    const f = fakeConvex([]);
    const run = main([], deps({ convexRun: f.convexRun, git: () => ({ sha: "abc1234", dirty: ["M convex/questions.ts", "?? content/questions/new.json"] }) }));
    await expect(run).rejects.toThrow(Fail);
    await expect(run).rejects.toThrow(/dirty tree[\s\S]*M convex\/questions\.ts[\s\S]*\?\? content\/questions\/new\.json[\s\S]*abc1234-dirty/);
    expect(f.writes()).toEqual([]);
  });

  it("publishes a dirty tree with --force, recording <sha>-dirty", async () => {
    const f = fakeConvex([]);
    await main(["--force"], deps({ convexRun: f.convexRun, git: () => ({ sha: "abc1234", dirty: ["M a"] }) }));
    const syncs = f.calls.filter((c) => c.fn === "questions:sync").map((c) => ({ ...c, payload: c.payload as SyncPayload }));
    expect(new Set(syncs.map((c) => c.payload.commit))).toEqual(new Set(["abc1234-dirty"]));
    expect(log.at(-1)).toContain("at abc1234-dirty");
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
