import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { bankSize } from "./bankSize";

describe("bankSize", () => {
  it("counts the published questions in the repo's bank", () => {
    expect(bankSize()).toBeGreaterThan(0);
  });

  it("is null, not a throw, when there is no content directory", () => {
    expect(bankSize(mkdtempSync(join(tmpdir(), "bank-size-")))).toBeNull();
  });

  it("is zero for an empty bank", () => {
    const root = mkdtempSync(join(tmpdir(), "bank-size-"));
    mkdirSync(join(root, "content", "questions"), { recursive: true });
    writeFileSync(join(root, "content", "questions", "x.json"), "[]");
    expect(bankSize(root)).toBe(0);
  });
});
