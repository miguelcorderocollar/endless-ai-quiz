import { beforeEach, describe, expect, it, vi } from "vitest";

// AsyncStorage is a native module: a Map stands in, as in account.test.ts.
const disk = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => disk.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      disk.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      disk.delete(key);
    }),
  },
}));

const KEY = "endless-ai:profile:v1";

/** Reads the cached identity the way a cold launch does: off disk, through the sanitizer. */
async function hydrateWith(saved: unknown) {
  vi.resetModules();
  disk.clear();
  if (saved !== undefined) disk.set(KEY, JSON.stringify(saved));
  const { hydrateCaches, readProfileCache } = await import("./profileCache");
  await hydrateCaches();
  return readProfileCache();
}

const SAVED = { displayName: "Ada", handle: "ada", isAnonymous: false };

describe("the cached profile's role (#232)", () => {
  beforeEach(() => disk.clear());

  it.each(["admin", "user"] as const)("lets %s through", async (role) => {
    expect(await hydrateWith({ ...SAVED, role })).toEqual({ ...SAVED, role });
  });

  it.each([
    ["an unknown role", "root"],
    ["a different case", "Admin"],
    ["an inherited property name", "constructor"],
    ["a number", 1],
    ["null", null],
    ["a boolean", true],
    ["an object", { admin: true }],
  ])("turns %s into user", async (_name, role) => {
    expect((await hydrateWith({ ...SAVED, role }))?.role).toBe("user");
  });

  it("turns a missing role into user", async () => {
    expect((await hydrateWith(SAVED))?.role).toBe("user");
  });

  it("keeps the other fields, and drops what is not a profile", async () => {
    expect(await hydrateWith({ displayName: 5, handle: null, role: "admin", isAnonymous: "yes" })).toEqual({
      displayName: null,
      handle: null,
      role: "admin",
      isAnonymous: false,
    });
    for (const bad of [null, "admin", 3, ["admin"]]) expect(await hydrateWith(bad)).toBeNull();
    expect(await hydrateWith(undefined)).toBeNull();
  });
});

describe("the retired chart snapshots (#64)", () => {
  it("are removed from disk on launch, so the last player's series does not stay", async () => {
    vi.resetModules();
    disk.clear();
    const keys = ["history", "population"].map((n) => `endless-ai:stats-${n}:v1`);
    for (const key of keys) disk.set(key, JSON.stringify([{ t: 1, r: 1000 }]));
    const { hydrateCaches } = await import("./profileCache");
    await hydrateCaches();
    for (const key of keys) expect(disk.has(key)).toBe(false);
  });
});

describe("the retired published-list snapshot (#64)", () => {
  it("is removed from disk on launch, and the identity beside it is kept", async () => {
    vi.resetModules();
    disk.clear();
    disk.set("endless-ai:bank-list:v1", JSON.stringify({ questions: [{ id: "con-0001" }] }));
    disk.set(KEY, JSON.stringify({ displayName: "Ada", handle: "ada", role: "user", isAnonymous: false }));
    const { hydrateCaches, readProfileCache } = await import("./profileCache");
    await hydrateCaches();
    expect(disk.has("endless-ai:bank-list:v1")).toBe(false);
    expect(readProfileCache()?.handle).toBe("ada");
  });
});
