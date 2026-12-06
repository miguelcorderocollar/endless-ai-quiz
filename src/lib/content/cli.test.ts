import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { Fail, UsageError, intFlag, parseCli, runMain } from "../../../scripts/lib/cli.mts";
import { loadBankStrict } from "../../../scripts/lib/content.mts";

describe("parseCli", () => {
  const opts = { prod: { type: "boolean" }, count: { type: "string" } } as const;

  it("parses known flags", () => {
    expect(parseCli("x", opts, ["--prod", "--count", "3"]).values).toEqual({ prod: true, count: "3" });
    expect(parseCli("x", opts, []).values).toEqual({});
  });

  it("rejects an unknown flag with a usage line, so --prdo cannot slip through", () => {
    const run = () => parseCli("publish", opts, ["--prdo"]);
    expect(run).toThrow(UsageError);
    expect(run).toThrow("usage: publish [--prod] [--count <value>]");
  });

  it("rejects a missing value and stray positionals unless allowed", () => {
    expect(() => parseCli("x", opts, ["--count"])).toThrow(UsageError);
    expect(() => parseCli("x", opts, ["stray"])).toThrow(UsageError);
    expect(parseCli("probe", {}, ["A", "B"], "<title>...").positionals).toEqual(["A", "B"]);
  });
});

describe("intFlag", () => {
  it("uses the fallback when absent and rejects non-positive or non-integer values", () => {
    expect(intFlag("n", undefined, 7)).toBe(7);
    expect(intFlag("n", "12", 7)).toBe(12);
    for (const bad of ["0", "-1", "1.5", "abc"]) expect(() => intFlag("n", bad, 7)).toThrow(UsageError);
  });
});

describe("loadBankStrict", () => {
  it("loads a well-formed bank", () => {
    const dir = mkdtempSync(join(tmpdir(), "quiz-strict-"));
    try {
      writeFileSync(join(dir, "ok.json"), "[]");
      expect(loadBankStrict("fix it.", dir).fileErrors).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails with the file's own message, not a stack trace, on a malformed file", () => {
    const dir = mkdtempSync(join(tmpdir(), "quiz-strict-"));
    try {
      writeFileSync(join(dir, "bad.json"), "{not json");
      const run = () => loadBankStrict("fix it.", dir);
      expect(run).toThrow(Fail);
      expect(run).toThrow(/bad\.json: invalid JSON.*\nbank has file errors, fix it\./);
      expect(new UsageError("x").code).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runMain", () => {
  const here = fileURLToPath(import.meta.url);
  const meta = { url: pathToFileURL(here).href } as ImportMeta;

  const withArgv = async (argv: string[], fn: () => Promise<void>) => {
    const saved = { argv: process.argv, code: process.exitCode };
    process.argv = ["node", ...argv];
    try {
      await fn();
      return process.exitCode;
    } finally {
      process.argv = saved.argv;
      process.exitCode = saved.code;
    }
  };

  it("does nothing when the file is only imported", async () => {
    const main = vi.fn();
    await withArgv(["/somewhere/else.mts"], () => runMain(meta, main));
    expect(main).not.toHaveBeenCalled();
  });

  it("runs main with the flags when the file is the entry point, and exits with its code", async () => {
    const main = vi.fn().mockResolvedValue(3);
    expect(await withArgv([here, "--offline"], () => runMain(meta, main))).toBe(3);
    expect(main).toHaveBeenCalledWith(["--offline"]);
  });

  it("prints a usage error with its usage line and exits 2, as `validate --bogus` does", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const main = (argv: string[]) => void parseCli("validate", { offline: { type: "boolean" } }, argv);
    try {
      expect(await withArgv([here, "--bogus"], () => runMain(meta, main))).toBe(2);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("usage: validate [--offline]"));
    } finally {
      error.mockRestore();
    }
  });

  it("exits 1 on any other failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await withArgv([here], () => runMain(meta, () => Promise.reject(new Error("boom"))))).toBe(1);
    } finally {
      error.mockRestore();
    }
  });
});
