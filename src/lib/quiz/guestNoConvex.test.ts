import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Guests make zero Convex calls (docs/architecture.md, #222). In the app a
 * screen reaches Convex through a hook or an imperative `client.*` call. This
 * source scan, over `apps/mobile/src/app`, `components` and `lib` (the screens'
 * hooks and the answer pipeline live there since #185), keeps both honest
 * without a device:
 *
 * - every `useQuery` ends in the guard `isAuthenticated ? {} : "skip"` as its
 *   whole final argument;
 * - the other Convex hooks are refused outright;
 * - every imperative `client.query/mutation/action` is an entry in an
 *   allow-list of reviewed call sites, so a new one fails until reviewed.
 *
 * `app/account.tsx` is the sign-in flow and is exempt. `lib/account.ts` is its
 * client half (claim on sign-in, rename, reset) and is in the allow-list, so a
 * new call there fails until reviewed.
 */
const ROOT = join(__dirname, "../../../apps/mobile/src");
const SIGN_IN_FLOW = new Set(["app/account.tsx"]);

/** Reviewed imperative calls, each already behind `isAuthenticated`. Count per file. */
const IMPERATIVE_ALLOW: Record<string, number> = {
  "lib/account.ts": 8, // sign-in sync (ensureProfile, me, claimProgress, myStats, myCompleted), rename, reset
  "lib/useProfileData.ts": 1, // ensureStats
  "lib/recordAnswer.ts": 1, // answer (outbox drain), only with a client from a signed-in screen
  "components/SyncStatus.tsx": 1, // answer (outbox drain)
};

const GUARD = /,\s*isAuthenticated \? \{\} : "skip"\s*\)$/;
const REFUSED_HOOKS = ["useMutation", "useAction", "usePaginatedQuery", "useQueries", "useConvex", "useSubscription"];

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
}

/** Every `useQuery(` / `useQuery<…>(` call, as source text up to the matching paren. */
export function queryCalls(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/\buseQuery\s*(?:<[^()]*>)?\s*\(/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < source.length && depth > 0) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    out.push(source.slice(m.index, i));
  }
  return out;
}

/** Hooks imported under another name still count: the import list is scanned too. */
export function refusedHookUses(source: string): string[] {
  const found: string[] = [];
  for (const hook of REFUSED_HOOKS) {
    if (new RegExp(`\\b${hook}\\b`).test(source)) found.push(hook);
  }
  return found;
}

/**
 * Every imperative call, whatever it is given. Since #183 the first argument is
 * the generated `api.module.fn`, but the count does not depend on that spelling:
 * a call that passes a variable or a hand-made reference is counted too, so it
 * fails until reviewed like any other.
 */
export function imperativeCalls(source: string): number {
  return [...source.matchAll(/\.(query|mutation|action)\(/g)].length;
}

describe("guest makes no Convex call in the app (#222)", () => {
  const sources = [...files("app"), ...files("components"), ...files("lib")]
    .filter((f) => !SIGN_IN_FLOW.has(f))
    .map((f) => [f, readFileSync(join(ROOT, f), "utf8")] as const);

  it("scans the screens", () => {
    expect(sources.length).toBeGreaterThan(3);
    expect(sources.flatMap(([, s]) => queryCalls(s)).length).toBeGreaterThan(0);
  });

  it.each(sources)("%s: queries are guarded, no other hooks, calls are reviewed", (file, source) => {
    for (const call of queryCalls(source)) expect(call).toMatch(GUARD);
    expect(refusedHookUses(source)).toEqual([]);
    expect(imperativeCalls(source)).toBe(IMPERATIVE_ALLOW[file] ?? 0);
  });

  it.each([
    ["inverted guard", 'useQuery(meRef, !isAuthenticated ? {} : "skip")'],
    ["isLoading key", 'useQuery(meRef, isLoading ? {} : "skip")'],
    ["computed args", "useQuery(meRef, args)"],
    ["no args", "useQuery(meRef)"],
    ["wrong skip arm", 'useQuery(meRef, isAuthenticated ? "skip" : {})'],
    ["generic, unguarded", "useQuery<Foo>(meRef, {})"],
  ])("the guard rejects %s", (_name, call) => {
    const [found] = queryCalls(call);
    expect(found).toBeDefined();
    expect(found).not.toMatch(GUARD);
  });

  it("the guard accepts the real one, with or without a generic", () => {
    for (const call of ['useQuery(meRef, isAuthenticated ? {} : "skip")', 'useQuery<Foo>(meRef, isAuthenticated ? {} : "skip")']) {
      expect(queryCalls(call)[0]).toMatch(GUARD);
    }
  });

  it("refuses other hooks, aliased imports included", () => {
    expect(refusedHookUses('import { useMutation as um } from "convex/react";')).toEqual(["useMutation"]);
    expect(refusedHookUses("const c = useConvex();")).toEqual(["useConvex"]);
  });

  it("counts imperative calls on the generated api, and any other first argument", () => {
    expect(
      imperativeCalls("client.mutation(api.answers.answer, a); client.query(api.users.me, {})"),
    ).toBe(2);
    expect(imperativeCalls("client.mutation(\n  api.answers.answer,\n  a)")).toBe(1);
    expect(imperativeCalls("client.action(ref, a); c.query(someFn)")).toBe(2);
    expect(imperativeCalls("useQuery(api.users.me, isAuthenticated ? {} : \"skip\")")).toBe(0);
  });

  it("calls the generated api, never a hand-written reference (#183)", () => {
    for (const [file, source] of sources) {
      expect(source, file).not.toMatch(/\bmakeFunctionReference\b/);
      expect(source, file).not.toMatch(/\b(?:from|import)\s*\(?\s*["'](?:\.\/|@\/lib\/)api["']/);
    }
  });
});
