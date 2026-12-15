import { beforeEach, describe, expect, it, vi } from "vitest";

import { sanitizeFilter } from "../quiz/filter";
import { readFilter, writeFilter } from "./filter";

const KEY = "endless-ai:filter:v1";
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("window", { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  } });
});

describe("the stored category filter (#67)", () => {
  it("round-trips real categories", () => {
    writeFilter(["history", "open-source"]);
    expect(readFilter()).toEqual(["history", "open-source"]);
  });

  it("drops a renamed or removed key instead of keeping it, which would match nothing", () => {
    storage.set(KEY, JSON.stringify(["tech", "history", "gone"]));
    expect(readFilter()).toEqual(["history"]);
  });

  it("falls back to the whole bank (empty) when every key is stale", () => {
    storage.set(KEY, JSON.stringify(["tech", "gone"]));
    expect(readFilter()).toEqual([]);
  });

  it("ignores repeats and non-string entries", () => {
    expect(sanitizeFilter(["history", "history", 3, null, "labs"])).toEqual(["history", "labs"]);
  });

  it.each([["{{ nope"], ["42"], ['"history"'], ["null"], ['{"0":"history"}']])(
    "reads %s as the whole bank",
    (raw) => {
      storage.set(KEY, raw);
      expect(readFilter()).toEqual([]);
    },
  );
});
