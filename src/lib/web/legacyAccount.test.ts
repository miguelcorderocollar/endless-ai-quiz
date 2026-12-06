import { afterEach, describe, expect, it, vi } from "vitest";

import { LEGACY_MARKER_KEY, hadWebAccount, retireLegacyAccount } from "./legacyAccount";

function stubStorage(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries));
  vi.stubGlobal("window", { localStorage: {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  } });
  return map;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const PROGRESS = { "endless-ai:progress:v1": '{"rating":1100}' };

describe("hadWebAccount", () => {
  it("is false for a guest and for no storage", () => {
    stubStorage(PROGRESS);
    expect(hadWebAccount()).toBe(false);
    vi.unstubAllGlobals();
    expect(hadWebAccount()).toBe(false);
  });
  it("is true for an old Convex token, a signed-in cached profile or the marker", () => {
    stubStorage({ __convexAuthJWT_httpsxconvexcloud: "t" });
    expect(hadWebAccount()).toBe(true);
    stubStorage({ __convexAuthRefreshToken_httpsx: "t" });
    expect(hadWebAccount()).toBe(true);
    stubStorage({ "endless-ai:profile:v1": JSON.stringify({ handle: "p1", isAnonymous: false }) });
    expect(hadWebAccount()).toBe(true);
    stubStorage({ [LEGACY_MARKER_KEY]: "1" });
    expect(hadWebAccount()).toBe(true);
  });
  it("is false for an anonymous or corrupt cached profile", () => {
    stubStorage({ "endless-ai:profile:v1": JSON.stringify({ handle: "p1", isAnonymous: true }) });
    expect(hadWebAccount()).toBe(false);
    stubStorage({ "endless-ai:profile:v1": "{not json" });
    expect(hadWebAccount()).toBe(false);
  });
});

describe("retireLegacyAccount", () => {
  it("marks a former account, removes credentials and the orphaned outbox, keeps progress", () => {
    const map = stubStorage({
      ...PROGRESS,
      __convexAuthJWT_httpsxconvexcloud: "jwt",
      __convexAuthRefreshToken_httpsxconvexcloud: "refresh",
      "endless-ai:profile:v1": JSON.stringify({ handle: "p1", isAnonymous: false }),
      "endless-ai:answer-outbox:v1": "[]",
      "endless-ai:counts:v1": "{}",
    });
    expect(retireLegacyAccount()).toBe(true);
    expect(Object.fromEntries(map)).toEqual({ ...PROGRESS, [LEGACY_MARKER_KEY]: "1" });
    // A second load still knows, from the marker alone.
    expect(retireLegacyAccount()).toBe(true);
    expect(hadWebAccount()).toBe(true);
  });

  it("leaves a plain guest unmarked and drops only dead caches", () => {
    const map = stubStorage({ ...PROGRESS, "endless-ai:answer-outbox:v1": "[]", "endless-ai:profile:v1": '{"isAnonymous":true}' });
    expect(retireLegacyAccount()).toBe(false);
    expect(Object.fromEntries(map)).toEqual(PROGRESS);
  });

  it("survives storage that throws, and no storage at all", () => {
    const boom = () => { throw new Error("x"); };
    vi.stubGlobal("window", { localStorage: { length: 0, key: () => null, getItem: boom, setItem: boom, removeItem: boom } });
    expect(retireLegacyAccount()).toBe(false);
    vi.unstubAllGlobals();
    expect(retireLegacyAccount()).toBe(false);
  });
});
