import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { acceptableBundleStamps, nativeBankBundlePath, writeNativeBankBundle } from "./bankBundle";
import { bankMeta } from "./bankFile";

// The stamp is the commit time of the last content commit, so these tests make
// real commits with chosen dates in a scratch repo (#167).
const root = mkdtempSync(join(tmpdir(), "bank-stamp-"));
const content = join(root, "content", "questions");
const D1 = "2026-01-01T00:00:00Z";
const D2 = "2026-02-01T00:00:00Z";

function git(args: string[], date?: string) {
  execFileSync("git", args, {
    cwd: root,
    stdio: "ignore",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
    },
  });
}

function commit(message: string, date: string) {
  git(["add", "-A"]);
  git(["commit", "-m", message], date);
}

/** What `checkNativeBank` decides: the bundle's stamp must be an accepted one. */
function stampOk(): boolean {
  const meta = bankMeta(JSON.parse(readFileSync(nativeBankBundlePath(root), "utf8")));
  const stamps = acceptableBundleStamps(content);
  return !stamps || stamps.includes(new Date(meta!.generatedAt).toISOString());
}

function editContent() {
  const file = join(content, readdirSync(content)[0]!);
  const rows = JSON.parse(readFileSync(file, "utf8")) as { text: string }[];
  rows[0]!.text = `${rows[0]!.text} (edit ${Date.now()})`;
  writeFileSync(file, JSON.stringify(rows, null, 2));
}

beforeAll(() => {
  mkdirSync(content, { recursive: true });
  const first = readdirSync("content/questions").sort()[0]!;
  cpSync(join("content/questions", first), join(content, first));
  git(["init", "-q"]);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("has no verdict without git history", () => {
  const bare = mkdtempSync(join(tmpdir(), "bank-nogit-"));
  expect(acceptableBundleStamps(bare)).toBeNull();
  rmSync(bare, { recursive: true, force: true });
});

it("accepts the one-commit workflow and a follow-up bundle commit, refuses a stale stamp", () => {
  commit("content", D1);
  writeNativeBankBundle(root);
  commit("bundle", D2);
  // Bundle made after the content commit: stamped D1, content stamp is D1.
  expect(stampOk()).toBe(true);

  // Edit content, bundle while it is still uncommitted (stamp = last commit
  // that touched content, D1), then commit both at once.
  editContent();
  writeNativeBankBundle(root);
  expect(stampOk()).toBe(true);
  commit("content + bundle", "2026-03-01T00:00:00Z");
  expect(stampOk()).toBe(true);

  // A bundle stamped before both content commits was generated too early.
  const path = nativeBankBundlePath(root);
  const bundle = JSON.parse(readFileSync(path, "utf8"));
  bundle.generatedAt = "2025-06-01T00:00:00.000Z";
  writeFileSync(path, JSON.stringify(bundle));
  expect(stampOk()).toBe(false);
});
