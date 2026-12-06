import { describe, expect, it } from "vitest";

import { seededRandom } from "./core";
import { PRESENTATION_KEY, seedFor, type SeedStore } from "./presentation";

function memory(initial: Record<string, string> = {}): SeedStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe("seedFor", () => {
  it("keeps the seed for the same question across calls, so a reload keeps the order", () => {
    const store = memory();
    const first = seedFor("con-1", seededRandom(1), store);
    // A different random source must not matter once a seed is stored.
    expect(seedFor("con-1", seededRandom(2), store)).toBe(first);
    expect(seedFor("con-1", () => 0.5, store)).toBe(first);
  });

  it("draws a new seed when the question changes and forgets the old one", () => {
    const store = memory();
    const a = seedFor("con-1", seededRandom(1), store);
    const b = seedFor("con-2", seededRandom(2), store);
    expect(b).not.toBe(a);
    expect(JSON.parse(store.data[PRESENTATION_KEY]!)).toEqual({ id: "con-2", seed: b });
  });

  it("varies across sessions for the same question", () => {
    const seeds = new Set(
      Array.from({ length: 20 }, (_, i) => seedFor("con-1", seededRandom(i), memory())),
    );
    expect(seeds.size).toBeGreaterThan(15);
  });

  it("treats unreadable or malformed storage as empty", () => {
    for (const bad of ["not json", "null", '{"id":1,"seed":2}', '{"id":"con-1","seed":1.5}']) {
      const store = memory({ [PRESENTATION_KEY]: bad });
      expect(seedFor("con-1", () => 0.25, store)).toBe(0x40000000);
    }
  });

  it("still returns a seed with no storage, or storage that throws", () => {
    expect(seedFor("con-1", () => 0.5, null)).toBe(0x80000000);
    const broken: SeedStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(seedFor("con-1", () => 0.5, broken)).toBe(0x80000000);
  });
});
