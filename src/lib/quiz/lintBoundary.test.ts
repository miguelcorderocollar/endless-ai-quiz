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
