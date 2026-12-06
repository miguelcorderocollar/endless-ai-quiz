import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

/**
 * The shared core must not depend on a framework (#104). The rule lives in
 * `eslint.config.mjs`; this proves it actually fires, by linting a file that
 * does the forbidden thing, so deleting or loosening the rule fails here
 * instead of silently letting React into the core.
 */
const eslint = new ESLint();

async function messages(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result!.messages.filter((m) => m.ruleId === "no-restricted-imports");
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
