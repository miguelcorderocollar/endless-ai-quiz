import { afterEach, describe, expect, it, vi } from "vitest";

import { readItem, readJson, removeItem, removeKeys, writeItem, writeJson } from "./storage";

function stubStorage(store = new Map<string, string>()) {
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size; },
  } });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the localStorage helper (#175)", () => {
  it("round-trips JSON through the sanitizer", () => {
    stubStorage();
    writeJson("k", [1, 2]);
    expect(readJson("k", (raw) => (Array.isArray(raw) ? raw.length : -1), 0)).toBe(2);
  });

  it("is the fallback for a missing key or unparseable JSON, never a throw", () => {
    const store = stubStorage();
    expect(readJson("k", () => "sanitized", "fallback")).toBe("fallback");
    store.set("k", "{{ nope");
    expect(readJson("k", () => "sanitized", "fallback")).toBe("fallback");
  });

  it("hands whatever parses to the sanitizer", () => {
    stubStorage(new Map([["k", "null"]]));
    expect(readJson("k", (raw) => (raw === null ? "was null" : "other"), "fallback")).toBe("was null");
  });

  it("does nothing on the server, where there is no window", () => {
    vi.stubGlobal("window", undefined);
    expect(readItem("k")).toBeNull();
    expect(readJson("k", () => 1, 0)).toBe(0);
    expect(() => { writeItem("k", "v"); writeJson("k", 1); removeItem("k"); removeKeys(() => true); }).not.toThrow();
  });

  it("swallows a storage that throws (private browsing, quota)", () => {
    const boom = () => { throw new Error("SecurityError"); };
    vi.stubGlobal("window", { localStorage: {
      getItem: boom, setItem: boom, removeItem: boom, key: boom, get length(): number { return boom(); },
    } });
    expect(readItem("k")).toBeNull();
    expect(readJson("k", () => 1, 0)).toBe(0);
    expect(() => { writeItem("k", "v"); removeItem("k"); removeKeys(() => true); }).not.toThrow();
  });

  it("removes only the keys the predicate accepts", () => {
    const store = stubStorage(new Map([["a:1", "x"], ["a:2", "y"], ["b", "z"]]));
    removeKeys((key) => key.startsWith("a:"));
    expect([...store.keys()]).toEqual(["b"]);
  });
});
