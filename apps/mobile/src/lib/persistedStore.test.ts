import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
const gate = { getItem: null as null | Promise<void>, failSet: false, failGet: false };

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => {
      if (gate.failGet) throw new Error("disk");
      const value = disk.get(key) ?? null; // read at call time, as the device does
      await gate.getItem;
      return value;
    }),
    setItem: vi.fn(async (key: string, value: string) => {
      if (gate.failSet) throw new Error("disk full");
      disk.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      disk.delete(key);
    }),
  },
}));

import { createPersistedStore } from "./persistedStore";

type Box = { n: number };
const make = (extra = {}) =>
  createPersistedStore<Box>({
    key: "k",
    empty: { n: 0 },
    sanitize: (raw) =>
      typeof raw === "object" && raw !== null && typeof (raw as Box).n === "number"
        ? { n: (raw as Box).n }
        : { n: 0 },
    ...extra,
  });

beforeEach(() => {
  disk.clear();
  gate.getItem = null;
  gate.failSet = false;
  gate.failGet = false;
});

describe("createPersistedStore", () => {
  it("returns the same empty value until hydrated, then the stored one", async () => {
    disk.set("k", '{"n":4}');
    const store = make();
    expect(store.get()).toBe(store.get());
    expect(store.isHydrated()).toBe(false);
    await store.hydrate();
    expect(store.get()).toEqual({ n: 4 });
    expect(store.get()).toBe(store.get());
  });

  it("sanitizes on read: corrupt and unparseable values become empty", async () => {
    disk.set("k", '{"n":"x"}');
    const a = make();
    await a.hydrate();
    expect(a.get()).toEqual({ n: 0 });
    disk.set("k", "{not json");
    const b = make();
    await b.hydrate();
    expect(b.get()).toEqual({ n: 0 });
    expect(b.isHydrated()).toBe(true);
  });

  it("survives a failing read", async () => {
    gate.failGet = true;
    const store = make();
    await store.hydrate();
    expect(store.get()).toEqual({ n: 0 });
  });

  it("never overwrites a value set before hydration finished", async () => {
    disk.set("k", '{"n":1}');
    let release!: () => void;
    gate.getItem = new Promise<void>((r) => (release = r));
    const store = make();
    const pending = store.hydrate();
    store.set({ n: 9 });
    release();
    await pending;
    expect(store.get()).toEqual({ n: 9 });
  });

  it("merges a pre-hydration value with the stored one when asked to", async () => {
    disk.set("k", '{"n":1}');
    let release!: () => void;
    gate.getItem = new Promise<void>((r) => (release = r));
    const store = make({ merge: (stored: Box, current: Box) => ({ n: stored.n + current.n }) });
    const pending = store.hydrate();
    store.set({ n: 9 });
    release();
    await pending;
    expect(store.get()).toEqual({ n: 10 });
    expect(JSON.parse(disk.get("k") ?? "")).toEqual({ n: 10 });
  });

  it("writes through, notifies, and stops notifying after unsubscribe", async () => {
    const store = make();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.set({ n: 2 });
    expect(listener).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(disk.get("k")).toBe('{"n":2}');
    off();
    store.set({ n: 3 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps the new value when the write fails", async () => {
    gate.failSet = true;
    const store = make();
    store.set({ n: 5 });
    await Promise.resolve();
    expect(store.get()).toEqual({ n: 5 });
    expect(disk.has("k")).toBe(false);
  });

  it("clear empties memory and disk, and a late hydrate does not bring it back", async () => {
    disk.set("k", '{"n":7}');
    let release!: () => void;
    gate.getItem = new Promise<void>((r) => (release = r));
    const store = make({ merge: (stored: Box, current: Box) => ({ n: stored.n + current.n }) });
    const pending = store.hydrate(); // has already read n:7 when clear lands
    store.clear();
    release();
    await pending;
    expect(store.get()).toEqual({ n: 0 });
    expect(disk.has("k")).toBe(false);
  });

  it("notifies once on hydrate", async () => {
    const store = make();
    const listener = vi.fn();
    store.subscribe(listener);
    await store.hydrate();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("reads and writes an old on-disk shape through serialize", async () => {
    disk.set("k", '{"counts":[1]}');
    const store = createPersistedStore<number[] | null>({
      key: "k",
      empty: null,
      sanitize: (raw) => (raw as { counts?: number[] } | undefined)?.counts ?? null,
      serialize: (counts) => ({ counts }),
    });
    await store.hydrate();
    expect(store.get()).toEqual([1]);
    store.set([2]);
    await Promise.resolve();
    expect(disk.get("k")).toBe('{"counts":[2]}');
  });
});
