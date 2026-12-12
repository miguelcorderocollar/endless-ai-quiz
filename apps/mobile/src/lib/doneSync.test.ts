import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  },
}));

beforeEach(() => store.clear());

describe("sanitizeDoneSync", () => {
  it("keeps only whole, non-negative counts under a handle", async () => {
    const { sanitizeDoneSync } = await import("./doneSync");
    expect(sanitizeDoneSync({ ada: 30, grace: -1, lin: 1.5, "": 4, bob: "7", cy: null })).toEqual({ ada: 30 });
    expect(sanitizeDoneSync(null)).toEqual({});
    expect(sanitizeDoneSync([1, 2])).toEqual({});
    expect(sanitizeDoneSync("ada")).toEqual({});
  });

  it("bounds how many accounts it holds", async () => {
    const { sanitizeDoneSync } = await import("./doneSync");
    const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`u${i}`, i]));
    expect(Object.keys(sanitizeDoneSync(many))).toHaveLength(8);
  });
});

describe("the done-list counts", () => {
  it("are per account, and a missing account reads as unknown", async () => {
    vi.resetModules();
    const d = await import("./doneSync");
    d.writeDoneSyncCount("ada", 30);
    d.writeDoneSyncCount("grace", 4);
    expect(d.readDoneSyncCount("ada")).toBe(30);
    expect(d.readDoneSyncCount("grace")).toBe(4);
    expect(d.readDoneSyncCount("lin")).toBeUndefined();
    expect(d.readDoneSyncCount(null)).toBeUndefined();
    d.clearDoneSync("ada");
    expect(d.readDoneSyncCount("ada")).toBeUndefined();
    expect(d.readDoneSyncCount("grace")).toBe(4);
    d.clearDoneSync();
    expect(d.readDoneSyncCount("grace")).toBeUndefined();
  });

  it("drop the oldest account past the cap", async () => {
    vi.resetModules();
    const d = await import("./doneSync");
    for (let i = 0; i < 10; i++) d.writeDoneSyncCount(`u${i}`, i);
    expect(d.readDoneSyncCount("u0")).toBeUndefined();
    expect(d.readDoneSyncCount("u9")).toBe(9);
  });

  it("survive a restart through the persisted store", async () => {
    vi.resetModules();
    const first = await import("./doneSync");
    first.writeDoneSyncCount("ada", 12);
    await Promise.resolve();
    vi.resetModules();
    const second = await import("./doneSync");
    expect(second.readDoneSyncCount("ada")).toBeUndefined(); // not hydrated yet
    await second.hydrateDoneSync();
    expect(second.readDoneSyncCount("ada")).toBe(12);
  });
});
