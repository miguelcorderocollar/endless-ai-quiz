import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { LENGTH_CAPS } from "../questions/limits";
import {
  NARROW,
  OPTION_DENSE_OVER,
  QUESTION_LIMITS,
  SPACE,
  TYPE,
  WIDE,
  optionDensity,
  questionStep,
  type TypeStep,
} from "./tokens";

const css = readFileSync(join(process.cwd(), "src", "app", "globals.css"), "utf8");
const theme = /@theme\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
const declared = new Map(
  [...theme.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]),
);

/** "1.75rem" as px. Anything else is a failure, so a stray `px` or `em` size is caught. */
function px(value: string | undefined): number {
  const rem = /^(-?[0-9.]+)rem$/.exec(value ?? "");
  if (!rem) throw new Error(`expected a rem value, got "${value}"`);
  return Number(rem[1]) * 16;
}

describe("globals.css @theme matches the shared tokens", () => {
  for (const [name, step] of Object.entries(TYPE) as [string, TypeStep][]) {
    it(`text-${name}`, () => {
      expect(px(declared.get(`text-${name}`))).toBe(step.size);
      expect(px(declared.get(`text-${name}--line-height`))).toBe(step.line);
      const tracking = declared.get(`text-${name}--letter-spacing`);
      expect(tracking).toBe(step.tracking === undefined ? undefined : `${step.tracking}em`);
    });
  }

  it("declares no type step the tokens do not have", () => {
    const names = [...declared.keys()]
      .filter((key) => key.startsWith("text-") && !key.includes("--"))
      .map((key) => key.slice("text-".length));
    expect(names.sort()).toEqual(Object.keys(TYPE).sort());
  });

  it("spacing", () => {
    for (const [name, value] of Object.entries(SPACE)) {
      expect(px(declared.get(`spacing-${name}`)), name).toBe(value);
    }
    const names = [...declared.keys()]
      .filter((key) => key.startsWith("spacing-"))
      .map((key) => key.slice("spacing-".length));
    expect(names.sort()).toEqual(Object.keys(SPACE).sort());
  });

  it("the gutter narrows below NARROW and the question widens at Tailwind's sm", () => {
    expect(css).toContain(`@media (max-width: ${NARROW - 1}px)`);
    // Tailwind's default `sm` breakpoint, which the `sm:` question classes use.
    expect(WIDE).toBe(640);
  });
});

describe("length steps", () => {
  it("a question keeps the full size up to the first limit and steps down twice", () => {
    expect(questionStep(1)).toBe("lg");
    expect(questionStep(QUESTION_LIMITS.lg)).toBe("lg");
    expect(questionStep(QUESTION_LIMITS.lg + 1)).toBe("md");
    expect(questionStep(QUESTION_LIMITS.md)).toBe("md");
    expect(questionStep(QUESTION_LIMITS.md + 1)).toBe("sm");
    expect(questionStep(LENGTH_CAPS.text)).toBe("sm");
  });

  it("the steps get smaller, on phones and wide", () => {
    for (const prefix of ["question", "question-wide"] as const) {
      expect(TYPE[`${prefix}-lg`].size).toBeGreaterThan(TYPE[`${prefix}-md`].size);
      expect(TYPE[`${prefix}-md`].size).toBeGreaterThan(TYPE[`${prefix}-sm`].size);
    }
  });

  it("one long option makes the whole set dense", () => {
    const short = "x".repeat(OPTION_DENSE_OVER);
    expect(optionDensity([short, "b", "c", "d"])).toBe("regular");
    expect(optionDensity(["a", "b", `${short}x`, "d"])).toBe("dense");
    expect(optionDensity([])).toBe("regular");
  });

  it("a one-line option row and the masthead are at least a touch target tall", () => {
    const optionPadding = 24; // py-3, top and bottom
    expect(TYPE.option.line + optionPadding).toBeGreaterThanOrEqual(SPACE.target);
    expect(TYPE["option-dense"].line + optionPadding).toBeGreaterThanOrEqual(SPACE.target);
    expect(SPACE.masthead).toBeGreaterThanOrEqual(SPACE.target);
  });
});
