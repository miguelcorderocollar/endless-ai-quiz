import { beforeEach, describe, expect, it, vi } from "vitest";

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

const PROGRESS = "endless-ai:progress:v1";
const FILTER = "endless-ai:filter:v1";

/** A fresh module, hydrated from `disk`, the way a cold start reads it. */
async function launch() {
  vi.resetModules();
  const module = await import("./progress");
  await module.hydrateProgress();
  return module;
}

async function loaded(saved: unknown) {
  disk.set(PROGRESS, typeof saved === "string" ? saved : JSON.stringify(saved));
  const { progressStore } = await launch();
  return progressStore.get();
}

beforeEach(() => {
  disk.clear();
});

/**
 * Progress is read back out of AsyncStorage on every launch through the shared
 * `sanitizeProgress`, the same function the web uses, so these are the web's
 * `progress.test.ts` cases on the app side plus the saves that are already on
 * players' phones.
 */
describe("progress on hydrate", () => {
  it("starts empty when nothing is stored", async () => {
    const { progressStore, EMPTY_PROGRESS } = await launch();
    expect(progressStore.get()).toEqual(EMPTY_PROGRESS);
    expect(progressStore.isHydrated()).toBe(true);
  });

  it("falls back to the empty progress on unparseable JSON", async () => {
    expect(await loaded("{not json")).toMatchObject({ rating: 1000, answered: 0, completed: [] });
  });

  it("repairs a corrupt save instead of passing it on (#184)", async () => {
    const parsed = await loaded({ rating: "x", completed: "oops", answered: -5 });
    expect(parsed).toMatchObject({ rating: 1000, completed: [], answered: 0, recent: [] });
    expect(parsed.serverAnswered).toBeUndefined();
  });

  it("repairs every field of a hand-edited save", async () => {
    const parsed = await loaded({
      rating: Number.NaN,
      answered: "9",
      correct: { n: 1 },
      streak: 0,
      lastPlayed: 20260101,
      completed: ["mod-0001", "mod-0001", 7, ""],
      recent: null,
    });
    expect(parsed).toEqual({
      rating: 1000,
      answered: 0,
      correct: 0,
      streak: 0,
      streakTracked: true,
      lastPlayed: "",
      completed: ["mod-0001"],
      recent: [],
    });
  });

  it("treats a value that is not an object as empty", async () => {
    for (const bad of ["null", "[1,2]", '"text"', "42"]) {
      expect(await loaded(bad)).toMatchObject({ rating: 1000, answered: 0 });
    }
  });

  it("fills in missing fields from a partial save", async () => {
    const parsed = await loaded({ rating: 1240, answered: 9 });
    expect(parsed).toMatchObject({ rating: 1240, answered: 9, streak: 0, completed: [], recent: [] });
  });

  it("loads a save from before serverAnswered existed, unchanged (#215)", async () => {
    const old = {
      rating: 1240,
      answered: 9,
      correct: 5,
      streak: 2,
      lastPlayed: "2026-01-01",
      completed: ["mod-0001", "hst-0007"],
      recent: [{ id: "mod-0001", correct: true, at: 111 }],
    };
    const parsed = await loaded(old);
    // Unchanged but for the streak, which predates #68 and is rebuilt from
    // the ring: one right answer at the end.
    expect(parsed).toEqual({ ...old, streak: 1, streakTracked: true });
    expect("serverAnswered" in parsed).toBe(false);
  });

  it("loads a signed-in save with serverAnswered, flooring it", async () => {
    const parsed = await loaded({ rating: 1100, answered: 50, serverAnswered: 31.9 });
    expect(parsed).toMatchObject({ rating: 1100, answered: 50, serverAnswered: 31 });
  });

  it("drops a serverAnswered that is not a usable count", async () => {
    for (const bad of ["7", -1, null, {}, [1]]) {
      expect((await loaded({ serverAnswered: bad })).serverAnswered).toBeUndefined();
    }
  });

  it("drops recent entries that are not answer records and caps the buffer", async () => {
    const parsed = await loaded({
      recent: [
        { id: "mod-0001", correct: true, at: 111 },
        { id: 42, correct: true, at: 1 },
        { id: "mod-0002", correct: "yes", at: 2 },
        null,
        { correct: false, at: 3 },
        { id: "mod-0003", correct: false },
      ],
    });
    expect(parsed.recent).toEqual([
      { id: "mod-0001", correct: true, at: 111 },
      { id: "mod-0003", correct: false, at: 0 },
    ]);
    const many = Array.from({ length: 400 }, (_, i) => ({ id: `mod-${i}`, correct: true, at: i }));
    const capped = await loaded({ recent: many });
    expect(capped.recent).toHaveLength(100);
    expect(capped.recent.at(-1)?.id).toBe("mod-399");
  });

  it("writes what it sets back in the shape it reads", async () => {
    const { progressStore, updateProgress } = await launch();
    updateProgress({ ...progressStore.get(), rating: 1042, answered: 3, serverAnswered: 3 });
    expect(JSON.parse(disk.get(PROGRESS) ?? "")).toMatchObject({ rating: 1042, serverAnswered: 3 });
    expect((await launch()).progressStore.get()).toMatchObject({ rating: 1042, serverAnswered: 3 });
  });
});

describe("filter on hydrate", () => {
  async function filterOf(saved: unknown) {
    disk.set(FILTER, typeof saved === "string" ? saved : JSON.stringify(saved));
    return (await launch()).filterStore.get();
  }

  it("drops a key that no longer exists (#184)", async () => {
    expect(await filterOf(["concepts", "retired-key"])).toEqual(["concepts"]);
  });

  it("keeps a valid filter written by an earlier build", async () => {
    expect(await filterOf(["history", "open-source"])).toEqual(["history", "open-source"]);
  });

  it("is empty for a filter of only dead keys, so the whole bank plays", async () => {
    expect(await filterOf(["gone", "also-gone"])).toEqual([]);
  });

  it("drops non-strings and repeats, and survives a non-array or bad JSON", async () => {
    expect(await filterOf(["history", 3, null, "history"])).toEqual(["history"]);
    expect(await filterOf({ history: true })).toEqual([]);
    expect(await filterOf("{oops")).toEqual([]);
  });

  it("is empty when nothing is stored", async () => {
    expect((await launch()).filterStore.get()).toEqual([]);
  });
});
