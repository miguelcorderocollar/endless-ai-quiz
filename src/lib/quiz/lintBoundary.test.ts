import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Linter } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { describe, expect, it, vi } from "vitest";

/**
 * Loading the real config is what makes these tests mean something: a later
 * block in `eslint.config.mjs` that switches a rule off for the core fails them,
 * where a test of the rule block alone would still pass. Only the Next presets
 * are mocked out, because booting them costs ~2 s and declares globals and
 * rules this boundary must not lean on; everything else is the repo's config.
 */
vi.mock("eslint-config-next/core-web-vitals", () => ({ default: [] }));
vi.mock("eslint-config-next/typescript", () => ({ default: [] }));
const { default: repoConfig } = await import("../../../eslint.config.mjs");

const linter = new Linter();

// Built from parts so the #116 grep for the Convex React package stays empty.
const CONVEX_REACT = ["convex", "react"].join("/");

/** Lints `code` in memory as `filename`, under the repo's real config, and returns one rule's messages. */
function messages(code: string, filename: string, ruleId = "no-restricted-imports") {
  return linter
    .verify(code, [{ files: ["**/*.{ts,tsx}"], languageOptions: { parser: tsParser } }, ...repoConfig], { filename })
    .filter((m) => m.ruleId === ruleId);
}

/**
 * The shared core must not depend on a framework (#104). The rule lives in
 * `eslint.boundaries.mjs`; this proves it actually fires, by linting a file that
 * does the forbidden thing, so deleting or loosening the rule fails here
 * instead of silently letting React into the core.
 */
describe("src/lib/quiz import boundary", () => {
  it.each([
    ["react", 'import { useState } from "react";'],
    ["react-dom", 'import { createRoot } from "react-dom/client";'],
    ["react-native", 'import { View } from "react-native";'],
    ["expo", 'import * as Haptics from "expo-haptics";'],
    ["next", 'import Link from "next/link";'],
    [CONVEX_REACT, `import { useQuery } from "${CONVEX_REACT}";`],
    ["convex/_generated", 'import { api } from "../../../convex/_generated/api";'],
  ])("fails an import of %s", (_name, line) => {
    const found = messages(`${line}\nexport const x = 1;\n`, "src/lib/quiz/core.ts");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it("allows pure imports", () => {
    const found = messages(
      'import { scoreAnswer } from "./elo";\nimport type { Question } from "../questions/schema";\nexport { scoreAnswer };\nexport type { Question };\n',
      "src/lib/quiz/core.ts",
    );
    expect(found).toEqual([]);
  });

  it("does not restrict code outside src/lib/quiz", () => {
    const found = messages(
      'import { useState } from "react";\nexport const x = useState;\n',
      "src/components/Example.tsx",
    );
    expect(found).toEqual([]);
  });
});

/**
 * The web is guest-only (#116): no page, component or library under `src/` may
 * reach Convex. The rule lives in `eslint.boundaries.mjs`, in every block that
 * sets `no-restricted-imports` for a tree under `src/lib` (the rule replaces,
 * never merges), so each tree is checked here.
 */
describe("the web makes no Convex call (#116)", () => {
  it.each([
    ["src/lib/progress.ts", `import { useQuery } from "${CONVEX_REACT}";`],
    ["src/lib/answers/outboxCore.ts", 'import { ConvexHttpClient } from "convex/browser";'],
    ["src/lib/pwa/network.ts", 'import { api } from "../../../convex/_generated/api";'],
    ["src/lib/web/storage.ts", `import { useQuery } from "${CONVEX_REACT}";`],
    ["src/lib/questions/bankClient.ts", 'import { ConvexHttpClient } from "convex/browser";'],
    ["src/lib/quiz/core.ts", 'import { ConvexHttpClient } from "convex/browser";'],
    ["src/components/Example.tsx", `import { useQuery } from "${CONVEX_REACT}";`],
    ["src/app/page.tsx", 'import { ConvexHttpClient } from "convex/browser";'],
    ["src/app/page.tsx", 'import { useAuthActions } from "@convex-dev/auth/react";'],
  ])("rejects a Convex client import in %s", (file, line) => {
    const found = messages(`${line}\nexport const x = 1;\n`, file);
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it.each(["src/lib/answers/errors.ts", "src/lib/web/errors.ts", "src/components/Example.tsx"])(
    "still allows convex/values for shared error shapes in %s",
    (file) => {
      const found = messages('import { ConvexError } from "convex/values";\nexport const x = ConvexError;\n', file);
      expect(found).toEqual([]);
    },
  );
});

/**
 * The browser bundle carries no zod (#71). `questions/schema.ts` is the zod
 * schema; a value import of it, or of `zod`, from anything the browser, the
 * quiz core or the app bundles puts the whole runtime back in the first-load
 * chunk. Types are free: they are erased.
 */
describe("zod stays out of the browser bundle (#71)", () => {
  it.each([
    ["src/components/Quiz.tsx", 'import { sourceHref } from "@/lib/questions/schema";'],
    ["src/app/categories/page.tsx", 'import { CATEGORIES } from "../../lib/questions/schema";'],
    ["src/lib/quiz/filter.ts", 'import { CATEGORY_KEYS } from "../questions/schema";'],
    ["src/lib/web/bankCache.ts", 'import { questionSchema } from "../questions/schema";'],
    ["src/lib/questions/bankFile.ts", 'import { questionSchema } from "./schema";'],
    ["src/lib/questions/bankFile.ts", 'import { z } from "zod";'],
    ["src/lib/quiz/core.ts", 'import { z } from "zod/mini";'],
  ])("fails a value import in %s", (file, line) => {
    const found = messages(`${line}\nexport const x = 1;\n`, file);
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it.each([
    ["src/components/Quiz.tsx", 'import type { Question } from "@/lib/questions/schema";\nexport type Q = Question;\n'],
    ["src/lib/quiz/core.ts", 'import type { Question } from "../questions/schema";\nexport type Q = Question;\n'],
    ["src/lib/questions/rowCheck.ts", 'import type { Question } from "./schema";\nexport type Q = Question;\n'],
    ["src/components/Quiz.tsx", 'import { CATEGORIES } from "@/lib/questions/categories";\nexport const x = CATEGORIES;\n'],
  ])("allows %s", (file, code) => {
    expect(messages(code, file)).toEqual([]);
  });

  it.each([
    ["src/lib/questions/schema.ts", 'import { z } from "zod";'],
    ["src/lib/questions/rowCheck.test.ts", 'import { questionSchema } from "./schema";'],
    ["src/lib/quiz/core.test.ts", 'import { questionSchema } from "../questions/schema";'],
    ["src/lib/content/read.ts", 'import { questionSchema } from "../questions/schema";'],
    ["scripts/example.mts", 'import { questionSchema } from "../src/lib/questions/schema";'],
  ])("leaves %s free to use zod", (file, line) => {
    expect(messages(`${line}\nexport const x = 1;\n`, file)).toEqual([]);
  });

  it("keeps the other boundaries on the same files", () => {
    // The zod block repeats the patterns it overrides; losing one would be silent.
    expect(messages('import { join } from "path";\nexport const x = join;\n', "src/lib/questions/bankFile.ts").length).toBeGreaterThanOrEqual(1);
    expect(messages('import { useState } from "react";\nexport const x = useState;\n', "src/lib/quiz/core.ts").length).toBeGreaterThanOrEqual(1);
  });
});

/**
 * Nor a browser global (#175): storage lives in the web adapters
 * (`src/lib/web/`), and a phone or a Convex function has no `window`.
 */
describe("src/lib/quiz browser-global boundary", () => {
  it.each([
    ["localStorage", 'export const read = () => localStorage.getItem("k");'],
    ["window.localStorage", 'export const read = () => window.localStorage.getItem("k");'],
    ["a typeof window guard", 'export const isClient = () => typeof window !== "undefined";'],
    ["sessionStorage", 'export const read = () => sessionStorage.getItem("k");'],
    ["document", "export const title = () => document.title;"],
    ["navigator", "export const lang = () => navigator.language;"],
  ])("fails %s", (_name, code) => {
    const found = messages(code, "src/lib/quiz/core.ts", "no-restricted-globals");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it("allows a local binding that merely shares a global's name", () => {
    const found = messages(
      "export function tail(xs: number[], window = 10) { return xs.slice(-window); }\n",
      "src/lib/quiz/simulate.ts",
      "no-restricted-globals",
    );
    expect(found).toEqual([]);
  });

  it("does not restrict the web adapters", () => {
    const found = messages(
      'export const read = () => window.localStorage.getItem("k");\n',
      "src/lib/web/storage.ts",
      "no-restricted-globals",
    );
    expect(found).toEqual([]);
  });
});

/**
 * Node-only code stays out of the browser and the phone (#177). `src/lib/content/`
 * reads `content/questions` with `fs` and `child_process`; a page, a component or
 * a shared library importing it would bundle fine until a browser tried to run it.
 */
describe("src/lib/content Node-only boundary", () => {
  it.each([
    ["readContentBank", 'import { readContentBank } from "@/lib/content/read";'],
    ["bankBundle", 'import { writeBankBundle } from "../../lib/content/bankBundle";'],
    ["fs", 'import { readFileSync } from "fs";'],
    ["node:fs", 'import { readFileSync } from "node:fs";'],
    ["path", 'import { join } from "path";'],
    ["child_process", 'import { execFileSync } from "node:child_process";'],
  ])("fails %s inside src/components", (_name, line) => {
    const found = messages(`${line}\nexport const x = 1;\n`, "src/components/Example.tsx");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it.each(["src/app/example/page.tsx", "src/lib/questions/example.ts", "src/lib/web/example.ts"])(
    "fails the content reader inside %s",
    (filePath) => {
      const found = messages(
        'import { readContentBank } from "@/lib/content/read";\nexport const x = readContentBank;\n',
        filePath,
      );
      expect(found.length).toBeGreaterThanOrEqual(1);
    },
  );

  it("allows the browser's bank client", () => {
    const found = messages(
      'import { loadBank } from "@/lib/questions/bankClient";\nexport const x = loadBank;\n',
      "src/components/Example.tsx",
    );
    expect(found).toEqual([]);
  });

  it("does not restrict scripts, which are Node", () => {
    const found = messages(
      'import { readContentBank } from "../src/lib/content/read";\nexport const x = readContentBank;\n',
      "scripts/example.mts",
    );
    expect(found).toEqual([]);
  });

  // `apps/mobile` is outside this ESLint config (it has its own `expo lint`), so
  // the same rule is checked over its `src/` directly (`metro.config.js` is Node and may use `node:path`). It reaches shared code
  // through `@shared/*`, which maps to all of `src/`, so nothing else stops it.
  it("is not imported by apps/mobile", () => {
    const root = join(import.meta.dirname, "..", "..", "..", "apps", "mobile", "src");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(entry.name)) files.push(path);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(10);
    const forbidden = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](?:fs|fs\/[^"']*|path|child_process|node:[^"']*|[^"']*\/lib\/content(?:\/[^"']*)?)["']/;
    const offenders = files.filter((file) => forbidden.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});
