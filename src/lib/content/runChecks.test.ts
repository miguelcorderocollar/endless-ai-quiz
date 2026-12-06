import { describe, expect, it, vi } from "vitest";

import { type Deps, validateBank } from "../../../scripts/lib/runChecks.mts";
import { question } from "./checks/fixtures";

const pages = (map: Record<string, string>): Deps["resolveIntros"] => async (titles, offline) =>
  new Map(
    titles.map((t) => [
      t,
      t in map ? { ok: true as const, intro: map[t]! } : { ok: false as const, reason: offline ? "not checked (offline mode)" : "no page" },
    ]),
  );

const deps = (over: Partial<Deps> = {}): Deps => ({
  resolveIntros: pages({ "GPT-4": "GPT-4 is a model made by OpenAI." }),
  fetchFullText: async () => null,
  probe: async () => ({ ok: true, status: 200 }),
  nativeBankStale: () => null,
  ...over,
});

const run = (questions: ReturnType<typeof question>[], over: Parameters<typeof validateBank>[0] = {}) =>
  validateBank({ bank: { questions, fileErrors: [] }, deps: deps(), ...over });

describe("validateBank", () => {
  it("returns no findings for a grounded question", async () => {
    expect((await run([question()])).findings).toEqual([]);
  });

  it("reports file errors as schema findings and a stale native bank first", async () => {
    const { findings } = await validateBank({
      bank: { questions: [], fileErrors: [{ file: "x.json[2]", issues: ["a", "b"] }] },
      deps: deps({ nativeBankStale: () => "stale" }),
    });
    expect(findings).toEqual([
      { level: "error", rule: "schema", id: "x.json[2]", message: "a | b" },
      { level: "error", rule: "native-bank", id: "apps/mobile/assets/bank.json", message: "stale" },
    ]);
  });

  it("rejects options that are all the same answer", async () => {
    const bad = question({ options: Array(4).fill("OpenAI") });
    const rules = (await run([bad], { offline: true })).findings.map((f) => f.rule);
    expect(rules).toEqual(expect.arrayContaining(["duplicate-option", "answer-integrity"]));
  });

  describe("offline", () => {
    it("warns when a cached lead lacks the answer, and does not read the full article", async () => {
      const fetchFullText = vi.fn();
      const d = deps({ resolveIntros: pages({ "GPT-4": "Unrelated cached article lead." }), fetchFullText });
      const { findings } = await run([question()], { offline: true, deps: d });
      expect(findings).toMatchObject([{ id: "lab-0001", level: "warn", rule: "weak-grounding" }]);
      expect(findings[0]!.message).toContain("answer absent from cached lead");
      expect(fetchFullText).not.toHaveBeenCalled();
    });

    it("passes when the cached lead has the answer, and skips an uncached source", async () => {
      expect((await run([question()], { offline: true })).findings).toEqual([]);
      const uncached = deps({ resolveIntros: pages({}) });
      expect((await run([question()], { offline: true, deps: uncached })).findings).toEqual([]);
    });

    it("never checks URL sources", async () => {
      const probe = vi.fn();
      const q = question({ source: { kind: "url", url: "https://example.test", label: "x" } });
      await run([q], { offline: true, deps: deps({ probe }) });
      expect(probe).not.toHaveBeenCalled();
    });
  });

  describe("online", () => {
    it("downgrades a lead miss to a warning when the body has the answer", async () => {
      const d = deps({
        resolveIntros: pages({ "GPT-4": "Unrelated lead." }),
        fetchFullText: async () => "... OpenAI ...",
      });
      expect((await run([question()], { deps: d })).findings).toMatchObject([{ level: "warn", rule: "weak-grounding" }]);
    });

    it("errors when a page is missing, and when the answer is absent everywhere", async () => {
      const missing = await run([question()], { deps: deps({ resolveIntros: pages({}) }) });
      expect(missing.findings).toMatchObject([{ level: "error", rule: "ungrounded", message: "wikipedia check failed, no page" }]);
      const absent = deps({ resolveIntros: pages({ "GPT-4": "x" }), fetchFullText: async () => "y" });
      expect((await run([question()], { deps: absent })).findings).toMatchObject([{ level: "error", rule: "ungrounded" }]);
    });

    it("checks URL sources and unsourced explanations", async () => {
      const url = question({ id: "lab-0002", text: "Which URL question is this one?", source: { kind: "url", url: "https://example.test", label: "x" } });
      const none = question({ id: "lab-0003", text: "Which unsourced question is this?", source: { kind: "none" }, explanation: "too short to carry it alone" });
      const { findings } = await run([url, none], { deps: deps({ probe: async () => ({ ok: false, status: 404 }) }) });
      expect(findings.map((f) => `${f.id} ${f.rule}`)).toEqual(["lab-0003 ungrounded", "lab-0002 dead-source"]);
    });

    it("reports a lookup that could not run as a warning, apart from ungrounded content", async () => {
      const flaky = deps({
        resolveIntros: async () => new Map([["GPT-4", { ok: false as const, reason: "wikipedia api unreachable", transient: true }]]),
      });
      expect((await run([question()], { deps: flaky })).findings).toMatchObject([{ level: "warn", rule: "unchecked" }]);
      const noBody = deps({ resolveIntros: pages({ "GPT-4": "x" }), fetchFullText: async () => undefined });
      expect((await run([question()], { deps: noBody })).findings).toMatchObject([{ level: "warn", rule: "unchecked" }]);
      const blip = question({ id: "lab-0002", text: "Which URL question is this one?", source: { kind: "url", url: "https://example.test", label: "x" } });
      const { findings } = await run([blip], { deps: deps({ probe: async () => ({ ok: false, status: 503 }) }) });
      expect(findings).toMatchObject([{ id: "lab-0002", level: "warn", rule: "unchecked" }]);
    });

    it("checks source URLs eight at a time and keeps the findings in question order", async () => {
      const urls = Array.from({ length: 20 }, (_, i) =>
        question({ id: `lab-${String(i).padStart(4, "0")}`, text: `Which URL question number ${i} is this?`, source: { kind: "url", url: `https://example.test/${i}`, label: "x" } }),
      );
      let inFlight = 0;
      let peak = 0;
      const probe: Deps["probe"] = async (url) => {
        peak = Math.max(peak, ++inFlight);
        await new Promise((r) => setTimeout(r, Number(url.split("/").pop()) % 3));
        inFlight--;
        return { ok: false, status: 404 };
      };
      const { findings } = await run(urls, { deps: deps({ probe }) });
      expect(peak).toBe(8);
      expect(findings.map((f) => f.id)).toEqual(urls.map((q) => q.id));
    });
  });

  it("reports progress through log", async () => {
    const log = vi.fn();
    await run([question()], { offline: true, log });
    expect(log.mock.calls.map((c) => c[0])).toEqual([
      "Grounding 1 questions against 1 wikipedia articles",
      ".",
      "\n",
    ]);
  });

  it("finds nothing to ground in an empty bank", async () => {
    expect((await run([])).findings).toEqual([]);
  });
});
