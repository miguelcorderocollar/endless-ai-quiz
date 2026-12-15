import { describe, expect, it } from "vitest";
import { accuracyByCategory, localCategoryRows } from "./categoryAccuracy";

describe("localCategoryRows", () => {
  it("counts the bank per category and scores the recent answers against it", () => {
    const bank = [
      { id: "a", category: "history" },
      { id: "b", category: "history" },
      { id: "c", category: "technology" },
    ];
    const recent = [
      { id: "a", correct: true },
      { id: "b", correct: false },
      { id: "gone", correct: true },
    ];
    const rows = localCategoryRows(bank, recent);
    expect(rows.counts).toEqual([
      { category: "history", count: 2 },
      { category: "technology", count: 1 },
    ]);
    const acc = accuracyByCategory(rows.accuracy);
    expect(acc.get("history")?.pct).toBe(50);
    expect(acc.get("technology")).toBeUndefined();
  });
});
