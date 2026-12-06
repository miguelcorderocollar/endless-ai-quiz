import { describe, expect, it } from "vitest";
import { hadWebAccount } from "./legacyAccount";

function store(entries: Record<string, string>) {
  const keys = Object.keys(entries);
  return {
    length: keys.length,
    key: (i: number) => keys[i] ?? null,
    getItem: (k: string) => entries[k] ?? null,
  };
}

describe("hadWebAccount", () => {
  it("is false for a guest and for no storage", () => {
    expect(hadWebAccount(null)).toBe(false);
    expect(hadWebAccount(store({ "endless-ai:progress:v1": "{}" }))).toBe(false);
  });
  it("is true when an old Convex auth token is stored", () => {
    expect(hadWebAccount(store({ __convexAuthJWT_httpsxconvexcloud: "t" }))).toBe(true);
    expect(hadWebAccount(store({ __convexAuthRefreshToken_httpsx: "t" }))).toBe(true);
  });
  it("is true for a cached signed-in profile, false for an anonymous or corrupt one", () => {
    const key = "endless-ai:profile:v1";
    expect(hadWebAccount(store({ [key]: JSON.stringify({ handle: "p1", isAnonymous: false }) }))).toBe(true);
    expect(hadWebAccount(store({ [key]: JSON.stringify({ handle: "p1", isAnonymous: true }) }))).toBe(false);
    expect(hadWebAccount(store({ [key]: "{not json" }))).toBe(false);
  });
});
