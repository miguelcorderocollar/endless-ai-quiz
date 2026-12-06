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

  it("prints a transient failure as a warning with a re-run hint, and still passes", async () => {
    write("a.json", [question()]);
    const flaky: Deps = {
      ...deps,
      resolveIntros: async (titles) => new Map(titles.map((t) => [t, { ok: false as const, reason: "wikipedia api unreachable", transient: true }])),
    };
    expect(await main(["--dir", dir], flaky)).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("unchecked");
    expect(text).toContain("1 check(s) could not run");
    expect(text).toContain("validate passed");
  });
});
