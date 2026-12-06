import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

/**
 * The shared core must not depend on a framework (#104). The rule lives in
 * `eslint.config.mjs`; this proves it actually fires, by linting a file that
 * does the forbidden thing, so deleting or loosening the rule fails here
 * instead of silently letting React into the core.
 */
const eslint = new ESLint();

async function messages(code: string, filePath: string, ruleId = "no-restricted-imports") {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.filter((m) => m.ruleId === ruleId);
}

describe("src/lib/quiz import boundary", { timeout: 30_000 }, () => { // runs ESLint; 5 s flakes under load
  it.each([
    ["react", 'import { useState } from "react";'],
    ["react-dom", 'import { createRoot } from "react-dom/client";'],
    ["react-native", 'import { View } from "react-native";'],
    ["expo", 'import * as Haptics from "expo-haptics";'],
    ["next", 'import Link from "next/link";'],
    ["convex/react", 'import { useQuery } from "convex/react";'],
    ["convex/_generated", 'import { api } from "../../../convex/_generated/api";'],
  ])("fails an import of %s", async (_name, line) => {
    const found = await messages(`${line}\nexport const x = 1;\n`, "src/lib/quiz/core.ts");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it("allows pure imports", async () => {
    const found = await messages(
      'import { scoreAnswer } from "./elo";\nimport type { Question } from "../questions/schema";\nexport { scoreAnswer };\nexport type { Question };\n',
      "src/lib/quiz/core.ts",
    );
    expect(found).toEqual([]);
  });

  it("does not restrict code outside src/lib/quiz", async () => {
    const found = await messages(
      'import { useState } from "react";\nexport const x = useState;\n',
      "src/components/Example.tsx",
    );
    expect(found).toEqual([]);
  });
});

/**
 * Nor a browser global (#175): storage lives in the web adapters
 * (`src/lib/web/`), and a phone or a Convex function has no `window`.
 */
describe("src/lib/quiz browser-global boundary", { timeout: 30_000 }, () => { // runs ESLint
  it.each([
    ["localStorage", 'export const read = () => localStorage.getItem("k");'],
    ["window.localStorage", 'export const read = () => window.localStorage.getItem("k");'],
    ["a typeof window guard", 'export const isClient = () => typeof window !== "undefined";'],
    ["sessionStorage", 'export const read = () => sessionStorage.getItem("k");'],
    ["document", "export const title = () => document.title;"],
    ["navigator", "export const lang = () => navigator.language;"],
  ])("fails %s", async (_name, code) => {
    const found = await messages(code, "src/lib/quiz/core.ts", "no-restricted-globals");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it("allows a local binding that merely shares a global's name", async () => {
    const found = await messages(
      "export function tail(xs: number[], window = 10) { return xs.slice(-window); }\n",
      "src/lib/quiz/simulate.ts",
      "no-restricted-globals",
    );
    expect(found).toEqual([]);
  });

  it("does not restrict the web adapters", async () => {
    const found = await messages(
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
describe("src/lib/content Node-only boundary", { timeout: 30_000 }, () => { // runs ESLint
  it.each([
    ["readContentBank", 'import { readContentBank } from "@/lib/content/read";'],
    ["bankBundle", 'import { writeBankBundle } from "../../lib/content/bankBundle";'],
    ["fs", 'import { readFileSync } from "fs";'],
    ["node:fs", 'import { readFileSync } from "node:fs";'],
    ["path", 'import { join } from "path";'],
    ["child_process", 'import { execFileSync } from "node:child_process";'],
  ])("fails %s inside src/components", async (_name, line) => {
    const found = await messages(`${line}\nexport const x = 1;\n`, "src/components/Example.tsx");
    expect(found.length).toBeGreaterThanOrEqual(1);
    expect(found.every((m) => m.severity === 2)).toBe(true);
  });

  it.each(["src/app/example/page.tsx", "src/lib/questions/example.ts", "src/lib/web/example.ts"])(
    "fails the content reader inside %s",
    async (filePath) => {
      const found = await messages(
        'import { readContentBank } from "@/lib/content/read";\nexport const x = readContentBank;\n',
        filePath,
      );
      expect(found.length).toBeGreaterThanOrEqual(1);
    },
  );

  it("allows the browser's bank client", async () => {
    const found = await messages(
      'import { loadBank } from "@/lib/questions/bankClient";\nexport const x = loadBank;\n',
      "src/components/Example.tsx",
    );
    expect(found).toEqual([]);
  });

  it("does not restrict scripts, which are Node", async () => {
    const found = await messages(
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
