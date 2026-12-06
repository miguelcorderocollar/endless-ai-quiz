import { describe, expect, it } from "vitest";

import { localBank, localBankSize } from "./localBank";
import { CATEGORY_KEYS } from "@shared/lib/questions/schema";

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
