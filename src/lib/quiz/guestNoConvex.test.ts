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
 *   whole final argument, under whatever name it was imported as;
 * - the other Convex hooks are refused outright;
 * - every imperative `client.query/mutation/action/watchQuery` (or the
 *   `onUpdate` of a watch) is an entry in an allow-list of reviewed call sites,
 *   so a new one fails until reviewed, however it is spelled (`c.mutation (`,
 *   `c["mutation"](`);
 * - `anyApi` and hand-written function references are refused (#183, #232).
 *
 * `app/account.tsx` is the sign-in flow and is exempt. `lib/account.ts` is its
 * client half (claim on sign-in, rename, reset) and is in the allow-list, so a
 * new call there fails until reviewed.
 */
const ROOT = join(__dirname, "../../../apps/mobile/src");
const SIGN_IN_FLOW = new Set(["app/account.tsx"]);

/** Reviewed imperative calls, each already behind `isAuthenticated`. Count per file. */
const IMPERATIVE_ALLOW: Record<string, number> = {
  "lib/account.ts": 8, // sign-in sync (ensureProfile, me, claimProgress, myStats, progress.doneIds), rename, reset
  "lib/useProfileData.ts": 1, // ensureStats
  "lib/recordAnswer.ts": 1, // submitBatch (outbox drain), only with a client from a signed-in screen
  "components/SyncStatus.tsx": 1, // submitBatch (outbox drain)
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

/** `useQuery` plus every name it is imported under from `convex/react` (`useQuery as uq`). */
export function queryNames(source: string): string[] {
  const names = new Set(["useQuery"]);
  for (const imp of source.matchAll(/\bimport\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']convex\/react["']/g)) {
    for (const alias of (imp[1] ?? "").matchAll(/\buseQuery\s+as\s+([\w$]+)/g)) names.add(alias[1] ?? "");
  }
  return [...names];
}

/** Every `useQuery(` / `useQuery<…>(` call (or call of its alias), as source text up to the matching paren. */
export function queryCalls(source: string): string[] {
  const names = queryNames(source).map((n) => n.replace(/\$/g, "\\$"));
  const call = new RegExp(`(?<![\\w$])(?:${names.join("|")})\\s*(?:<[^()]*>)?\\s*\\(`, "g");
  const out: string[] = [];
  for (const m of source.matchAll(call)) {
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

/** What `ConvexReactClient` can be asked to run or subscribe to. */
const IMPERATIVE_METHODS = "query|mutation|action|watchQuery|onUpdate";
const IMPERATIVE = new RegExp(
  // `c.mutation(`, `c.mutation (`, `c?.mutation(`, `c.mutation?.(`
  `\\.\\s*(?:${IMPERATIVE_METHODS})\\s*(?:\\?\\.)?\\s*\\(` +
    // `c["mutation"](`, `c['mutation' ] (`
    `|\\[\\s*["'\`](?:${IMPERATIVE_METHODS})["'\`]\\s*\\]\\s*(?:\\?\\.)?\\s*\\(`,
  "g",
);

/**
 * Every imperative call, whatever it is given. Since #183 the first argument is
 * the generated `api.module.fn`, but the count does not depend on that spelling:
 * a call that passes a variable or a hand-made reference is counted too, so it
 * fails until reviewed like any other. The method may be spaced from its paren
 * or reached by bracket, and `watchQuery` / `onUpdate` subscribe like a query.
 */
export function imperativeCalls(source: string): number {
  return [...source.matchAll(IMPERATIVE)].length;
}

/** Ways to reach a function reference other than the generated `api` (#183). */
export function handWrittenReferenceUses(source: string): string[] {
  const found: string[] = [];
  if (/\bmakeFunctionReference\b/.test(source)) found.push("makeFunctionReference");
  if (/\banyApi\b/.test(source)) found.push("anyApi");
  if (/\b(?:from|import)\s*\(?\s*["'](?:\.\/|@\/lib\/)api["']/.test(source)) found.push("./api");
  return found;
}

/** Everything the scan holds one file to; empty means the file is clean. */
export function violations(source: string, allowedImperative = 0): string[] {
  const out: string[] = [];
  for (const call of queryCalls(source)) if (!GUARD.test(call)) out.push(`unguarded query: ${call}`);
  for (const hook of refusedHookUses(source)) out.push(`refused hook: ${hook}`);
  const imperative = imperativeCalls(source);
  if (imperative !== allowedImperative) out.push(`${imperative} imperative calls, ${allowedImperative} reviewed`);
  for (const use of handWrittenReferenceUses(source)) out.push(`hand-written reference: ${use}`);
  return out;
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
    expect(violations(source, IMPERATIVE_ALLOW[file] ?? 0)).toEqual([]);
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
    for (const [file, source] of sources) expect(handWrittenReferenceUses(source), file).toEqual([]);
  });

  // The gaps found in the review of #230 (#232): each one must fail the scan.
  const GUARDED = 'useQuery(api.users.me, isAuthenticated ? {} : "skip")';

  it.each([
    ["watchQuery", "const w = client.watchQuery(api.users.me, {});"],
    ["onUpdate", "watch.onUpdate(() => {});"],
    ["a space before the paren", "c.mutation (api.answers.answer, a);"],
    ["a newline before the paren", "c.query\n(api.users.me, {});"],
    ["a space after the dot", "c. mutation(api.answers.answer, a);"],
    ["bracket access", 'c["mutation"](api.answers.answer, a);'],
    ["bracket access, single quotes and spaces", "c[ 'action' ] (api.x.y, {});"],
    ["bracket access to watchQuery", 'c["watchQuery"](api.users.me, {});'],
    ["optional chaining", "c?.mutation(api.answers.answer, a);"],
    ["an optional call", "c.mutation?.(api.answers.answer, a);"],
  ])("the allow-list counts an imperative call by %s", (_name, call) => {
    expect(imperativeCalls(call)).toBe(1);
    expect(violations(call)).toHaveLength(1);
    expect(violations(call, 1)).toEqual([]);
  });

  it("does not count a method of the same name that is not a call", () => {
    expect(imperativeCalls("const q = api.users.query;")).toBe(0);
    expect(imperativeCalls('const label = "mutation";')).toBe(0);
    expect(imperativeCalls("const x = map['mutation'];")).toBe(0);
  });

  it("follows an aliased useQuery import, and fails it unguarded", () => {
    const imp = 'import { useConvexAuth, useQuery as uq } from "convex/react";\n';
    expect(queryNames(imp)).toEqual(["useQuery", "uq"]);
    expect(queryNames(imp.replace("uq", "$q"))).toEqual(["useQuery", "$q"]);
    expect(queryCalls(imp + "const me = uq(api.users.me, {});")).toEqual(["uq(api.users.me, {})"]);
    expect(violations(imp + "const me = uq(api.users.me, {});")).toHaveLength(1);
    expect(violations(imp + "const me = uq<Me>(api.users.me, {});")).toHaveLength(1);
    expect(violations(imp + 'const me = uq(api.users.me, isAuthenticated ? {} : "skip");')).toEqual([]);
    // An alias is only known from its import, so a plain function called `uq` is not a query.
    expect(queryCalls("const me = uq(api.users.me, {});")).toEqual([]);
  });

  it("still catches a multi-line aliased import and a namespace import", () => {
    expect(violations('import {\n  useQuery as uq,\n} from "convex/react";\nuq(ref, {});')).toHaveLength(1);
    expect(violations('import * as cr from "convex/react";\ncr.useQuery(ref, {});')).toHaveLength(1);
    expect(violations(GUARDED)).toEqual([]);
  });

  it("refuses anyApi, however it is imported", () => {
    expect(handWrittenReferenceUses('import { anyApi } from "convex/server";')).toEqual(["anyApi"]);
    expect(handWrittenReferenceUses('import { anyApi as a } from "convex/server";')).toEqual(["anyApi"]);
    expect(violations('import { anyApi } from "convex/server";\nconst api = anyApi;')).toHaveLength(1);
    expect(handWrittenReferenceUses("const f = makeFunctionReference('users:me');")).toEqual(["makeFunctionReference"]);
    expect(handWrittenReferenceUses('import { api } from "./api";')).toEqual(["./api"]);
    expect(handWrittenReferenceUses('import { api } from "@convex/_generated/api";')).toEqual([]);
  });
});
