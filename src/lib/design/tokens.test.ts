import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  BOTTOM_INSET,
  GUTTER,
  TARGET,
  colors,
  spacing,
  type,
  type TypeName,
} from "./tokens";

/**
 * Parity between `globals.css` (@theme) and the token module the native app
 * imports. A hand-edited value on either side fails here, which is the drift
 * path `apps/mobile/src/theme.ts` used to only ask people to watch.
 */

const css = readFileSync(
  fileURLToPath(new URL("../../app/globals.css", import.meta.url)),
  "utf8",
);

function themeBlock(source: string): string {
  const start = source.indexOf("@theme {");
  expect(start, "globals.css has an @theme block").toBeGreaterThan(-1);
  let depth = 0;
  for (let i = source.indexOf("{", start); i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i);
  }
  throw new Error("unterminated @theme block");
}

const theme = new Map<string, string>();
for (const [, name, value] of themeBlock(css).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
  theme.set(name!, value!.trim());
}

function get(name: string): string {
  const value = theme.get(name);
  expect(value, `@theme declares ${name}`).toBeDefined();
  return value!;
}

/** "0.75rem" -> 12, "12px" -> 12. */
function px(value: string): number {
  const match = /^(-?[\d.]+)(rem|px)$/.exec(value);
  expect(match, `"${value}" is a rem or px length`).not.toBeNull();
  return match![2] === "rem" ? Number(match![1]) * 16 : Number(match![1]);
}

/** "0.14em" -> 0.14. */
function em(value: string): number {
  const match = /^(-?[\d.]+)em$/.exec(value);
  expect(match, `"${value}" is an em length`).not.toBeNull();
  return Number(match![1]);
}

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

describe("globals.css @theme matches the shared tokens", () => {
  it("has the palette", () => {
    for (const [name, value] of Object.entries(colors)) {
      expect(get(`--color-${kebab(name)}`).toLowerCase()).toBe(value);
    }
  });

  it.each(Object.keys(type) as TypeName[])("has type scale step %s", (name) => {
    const token = type[name];
    const key = `--text-${kebab(name)}`;
    expect(px(get(key))).toBe(token.size);
    expect(px(get(`${key}--line-height`))).toBe(token.line);
    const tracking = theme.get(`${key}--letter-spacing`);
    expect(tracking === undefined ? 0 : em(tracking)).toBeCloseTo(token.tracking, 5);
    const weight = theme.get(`${key}--font-weight`);
    expect(weight === undefined ? 400 : Number(weight)).toBe(token.weight);
  });

  it("declares no type step the module lacks", () => {
    const declared = [...theme.keys()]
      .filter((key) => /^--text-[a-z]+(-[a-z]+)*$/.test(key))
      .map((key) => key.slice("--text-".length));
    expect(declared.sort()).toEqual(Object.keys(type).map(kebab).sort());
  });

  it("has the gutter, bottom inset and tap target", () => {
    expect(px(get("--spacing-gutter"))).toBe(GUTTER);
    expect(px(get("--spacing-inset-b"))).toBe(BOTTOM_INSET);
    expect(px(get("--spacing-target"))).toBe(TARGET);
  });

  it("keeps Tailwind's spacing step on the 4 grid the scale uses", () => {
    const step = px(get("--spacing"));
    expect(step).toBe(4);
    for (const value of spacing) expect(value % step).toBe(0);
  });
});

describe("the type scale", () => {
  it("never sets a line height below its size", () => {
    for (const token of Object.values(type)) expect(token.line).toBeGreaterThanOrEqual(token.size);
  });

  it("keeps reading text at 16 or more and small text at 12 or more", () => {
    expect(type.body.size).toBeGreaterThanOrEqual(16);
    expect(type.bodyLong.size).toBeGreaterThanOrEqual(16);
    expect(type.label.size).toBeGreaterThanOrEqual(12);
  });
});
