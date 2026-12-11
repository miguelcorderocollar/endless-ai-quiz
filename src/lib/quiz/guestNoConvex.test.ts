import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Guests make zero Convex calls (docs/architecture.md, #222). In the app the
 * only way a screen can reach Convex reactively is `useQuery` / `useMutation`,
 * so every one of them under `apps/mobile/src/app` and `components` must be
 * skipped while signed out. This is a source scan, not a render: it keeps the
 * invariant guarded without a device.
 *
 * `account.tsx` is the sign-in flow and is the one place allowed to talk to
 * Convex without a session.
 */
const ROOT = join(__dirname, "../../../apps/mobile/src");
const SIGN_IN_FLOW = new Set(["app/account.tsx"]);

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : [],
  );
}

/** Every `useQuery(` / `useMutation(` call with its source text up to the matching paren. */
export function hookCalls(source: string): { hook: string; call: string }[] {
  const out: { hook: string; call: string }[] = [];
  for (const m of source.matchAll(/\b(useQuery|useMutation)\(/g)) {
    let depth = 1;
    let i = m.index! + m[0].length;
    while (i < source.length && depth > 0) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    out.push({ hook: m[1] ?? "", call: source.slice(m.index!, i) });
  }
  return out;
}

describe("guest makes no Convex call in the app (#222)", () => {
  const sources = [...files("app"), ...files("components")]
    .filter((f) => !SIGN_IN_FLOW.has(f))
    .map((f) => [f, readFileSync(join(ROOT, f), "utf8")] as const);

  it("scans the screens", () => {
    expect(sources.length).toBeGreaterThan(3);
    expect(sources.flatMap(([, s]) => hookCalls(s)).length).toBeGreaterThan(0);
  });

  it.each(sources)("%s: every useQuery is skipped without auth, no useMutation", (_file, source) => {
    for (const { hook, call } of hookCalls(source)) {
      expect(hook, call).toBe("useQuery");
      expect(call, call).toMatch(/isAuthenticated \? \{\} : "skip"/);
    }
  });

  it("the scanner flags an unskipped query", () => {
    const [bad] = hookCalls("const x = useQuery(countsRef, {});");
    expect(bad?.call).not.toMatch(/"skip"/);
  });
});
