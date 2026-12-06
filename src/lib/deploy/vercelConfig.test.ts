import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * vercel.json is validated by Vercel's schema at deploy time, and a failure
 * there fails every deployment, production included, with no local signal.
 * An `ignoreCommand` over 256 characters did exactly that after #176.
 */
const config = JSON.parse(readFileSync("vercel.json", "utf8")) as Record<string, unknown>;

describe("vercel.json", () => {
  it.each(["buildCommand", "ignoreCommand", "installCommand"])(
    "%s fits Vercel's 256-character limit",
    (key) => {
      const value = config[key];
      if (value === undefined) return;
      expect(typeof value).toBe("string");
      expect((value as string).length).toBeLessThanOrEqual(256);
    },
  );
});

describe("scripts/vercel-ignore.sh", () => {
  // Exit 0 skips the build; anything else builds.
  const run = (env: Record<string, string>) =>
    spawnSync("bash", ["scripts/vercel-ignore.sh"], {
      env: { ...process.env, VERCEL_ENV: "", VERCEL_GIT_COMMIT_REF: "", VERCEL_GIT_COMMIT_MESSAGE: "", VERCEL_GIT_PREVIOUS_SHA: "", ...env },
    }).status;
  const missing = "0000000000000000000000000000000000000000";

  it("skips a preview of a non-UI branch", () => {
    expect(run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "wp1/1-x", VERCEL_GIT_COMMIT_MESSAGE: "Fix" })).toBe(0);
  });

  it("builds a preview of a ui/ branch when the anchor is unknown", () => {
    expect(
      run({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "ui/1-x", VERCEL_GIT_PREVIOUS_SHA: missing }),
    ).not.toBe(0);
  });

  it("builds a [preview] commit on any branch when the anchor is unknown", () => {
    expect(
      run({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "wp1/1-x",
        VERCEL_GIT_COMMIT_MESSAGE: "Try it [preview]",
        VERCEL_GIT_PREVIOUS_SHA: missing,
      }),
    ).not.toBe(0);
  });

  it("builds production when the anchor is unknown", () => {
    expect(run({ VERCEL_ENV: "production", VERCEL_GIT_PREVIOUS_SHA: missing })).not.toBe(0);
  });

  it("skips production when nothing changed since the anchor", () => {
    expect(run({ VERCEL_ENV: "production", VERCEL_GIT_PREVIOUS_SHA: "HEAD" })).toBe(0);
  });
});
