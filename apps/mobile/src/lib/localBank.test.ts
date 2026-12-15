import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: (key: string) => Promise.resolve(store.get(key) ?? null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
  },
}));

import bundled from "../../assets/bank.json";
import { bankVersion, hydrateBank, localBank, localBankSize, refreshRemoteBank } from "./localBank";
import { CATEGORY_KEYS } from "@shared/lib/questions/categories";

/**
 * The bank that ships inside the APK.
 *
 * The generated asset is committed, so these are the tests that would notice if
 * it were committed in a broken state — a half-written file, a bundle of
 * drafts, a row that no longer satisfies `questionSchema`. They cannot notice
 * staleness against `content/questions`; `npm run validate` does that, and fails
 * the build rather than this suite.
 *
 * The draw rules (no repeats, category filter, Elo matching) are tested once, in
 * `src/lib/quiz/core.test.ts`, because the draw itself lives there (#104).
 */
describe("localBank", () => {
  it("parses every row through the shared schema", () => {
    const bank = localBank();
    expect(bank.length).toBeGreaterThan(100);
    expect(localBankSize()).toBe(bank.length);
    // The categories come out narrowed to the schema's keys, which is only true
    // if every row parsed.
    const unknown = bank.filter((q) => !CATEGORY_KEYS.includes(q.category));
    expect(unknown).toEqual([]);
  });

  it("holds published questions only", () => {
    expect(localBank().filter((q) => q.status !== "published")).toEqual([]);
  });

  it("is in a stable order, so a session is reproducible", () => {
    const first = localBank().map((q) => q.id);
    expect(localBank().map((q) => q.id)).toEqual(first);
  });
});

describe("remote bank (#105)", () => {
  beforeEach(() => {
    store.clear();
    vi.unstubAllGlobals();
  });

  const remote = (over: Record<string, unknown>) =>
    JSON.stringify({ ...(bundled as object), ...over });

  function serve(body: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(body, { status: 200 }))),
    );
  }

  it("stores a newer remote bank and plays it from the next launch, not this one", async () => {
    const before = localBank();
    const newer = remote({ version: "ffffffffffff", generatedAt: "2999-01-01T00:00:00.000Z" });
    serve(newer);

    expect(await refreshRemoteBank("https://example.invalid/bank.json")).toBe(true);
    // Same launch: unchanged.
    expect(localBank()).toBe(before);

    // Next launch.
    await hydrateBank();
    expect(bankVersion().version).toBe("ffffffffffff");
    expect(localBank().length).toBe(before.length);
  });

  it("ignores a remote bank that is not newer or not valid", async () => {
    serve(remote({ version: "eeeeeeeeeeee", generatedAt: "2000-01-01T00:00:00.000Z" }));
    expect(await refreshRemoteBank("https://example.invalid/bank.json")).toBe(false);
    serve(remote({ version: "dddddddddddd", generatedAt: "2999-01-01T00:00:00.000Z", count: 3 }));
    expect(await refreshRemoteBank("https://example.invalid/bank.json")).toBe(false);
    serve("<html>not json</html>");
    expect(await refreshRemoteBank("https://example.invalid/bank.json")).toBe(false);
    expect(store.size).toBe(0);
  });

  it("does nothing without a configured URL", async () => {
    expect(await refreshRemoteBank(undefined)).toBe(false);
  });
});
