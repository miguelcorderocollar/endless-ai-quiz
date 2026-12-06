import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { main } from "../../../scripts/validate.mts";
import type { Deps } from "../../../scripts/lib/runChecks.mts";
import { question } from "./checks/fixtures";

const deps: Deps = {
  resolveIntros: async (titles) => new Map(titles.map((t) => [t, { ok: true as const, intro: "OpenAI made GPT-4." }])),
  fetchFullText: async () => null,
  probe: async () => ({ ok: true, status: 200 }),
  nativeBankStale: () => null,
};

describe("validate main", () => {
  let dir: string;
  let out: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "quiz-validate-"));
    out = [];
    vi.spyOn(console, "log").mockImplementation((s: string) => void out.push(s));
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  const write = (name: string, qs: unknown[]) => writeFileSync(join(dir, name), JSON.stringify(qs));

  it("passes a clean fixture bank", async () => {
    write("a.json", [question()]);
    expect(await main(["--offline", "--dir", dir], deps)).toBe(0);
    expect(out.join("\n")).toContain("validate passed");
  });

  // Issue #72, acceptance criterion 2.
  it("fails on a fixture with the same id in two files", async () => {
    write("a.json", [question({ id: "lab-0001", text: "Which company released GPT-4 in March 2023?" })]);
    write("b.json", [question({ id: "lab-0001", text: "Which lab made the GPT-4 model that came out in 2023?" })]);
    expect(await main(["--offline", "--dir", dir], deps)).toBe(1);
    const text = out.join("\n");
    expect(text).toContain("validate FAILED");
    expect(text).toMatch(/lab-0001 {2}duplicate-id {2}id appears 2 times/);
  });

  describe("a live run that could not check", () => {
    // What the Wikipedia breaker leaves behind once it trips: every uncached title is transient.
    const tripped: Deps = {
      ...deps,
      resolveIntros: async (titles) => new Map(titles.map((t) => [t, { ok: false as const, reason: "wikipedia api unreachable", transient: true }])),
    };

    it("is INCOMPLETE and exits non-zero, not a pass", async () => {
      write("a.json", [question()]);
      expect(await main(["--dir", dir], tripped)).toBe(1);
      const text = out.join("\n");
      expect(text).toContain("unchecked");
      expect(text).toContain("1 check(s) could not run");
      expect(text).toContain("validate INCOMPLETE");
      expect(text).not.toContain("validate passed");
    });

    it("passes with --allow-unchecked, still printing the warning", async () => {
      write("a.json", [question()]);
      expect(await main(["--dir", dir, "--allow-unchecked"], tripped)).toBe(0);
      expect(out.join("\n")).toContain("1 check(s) could not run");
      expect(out.join("\n")).toContain("validate passed");
    });

    it("emits a ::warning:: annotation in CI", async () => {
      vi.stubEnv("GITHUB_ACTIONS", "true");
      write("a.json", [question()]);
      await main(["--dir", dir, "--allow-unchecked"], tripped);
      expect(out.join("\n")).toMatch(/::warning::validate left 1 check\(s\) unchecked/);
      vi.stubEnv("GITHUB_ACTIONS", ""); // CI sets it for real, so "unset" must be stated, not assumed
      out.length = 0;
      await main(["--dir", dir, "--allow-unchecked"], tripped);
      expect(out.join("\n")).not.toContain("::warning::");
    });

    it("does not fail an offline run, which never reaches the network", async () => {
      write("a.json", [question()]);
      expect(await main(["--offline", "--dir", dir], tripped)).toBe(0);
    });

    it("does not count a bot wall as unchecked", async () => {
      write("a.json", [question({ source: { kind: "url", url: "https://walled.test", label: "x" } })]);
      expect(await main(["--dir", dir], { ...deps, probe: async () => ({ ok: false, status: 403 }) })).toBe(0);
      expect(out.join("\n")).toContain("bot-wall");
    });
  });

  it("still fails on a real error even with --allow-unchecked", async () => {
    write("a.json", [question({ id: "lab-0001" }), question({ id: "lab-0001", text: "Which lab made the second GPT-4 question?" })]);
    expect(await main(["--offline", "--allow-unchecked", "--dir", dir], deps)).toBe(1);
  });
});
