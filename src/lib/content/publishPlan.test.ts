import { describe, expect, it } from "vitest";

import { bank } from "./checks/fixtures";
import { type PublishRow, commitLabel, describeDiff, diffRows, isEmptyDiff, packBatches, toRow } from "./publishPlan";

const rows = (n: number) => bank(n).map(toRow);

describe("diffRows", () => {
  it("is empty when the target matches, ignoring order and source key order", () => {
    const local = rows(3);
    const remote = [...local].reverse().map((r) => ({ ...r, source: { label: "GPT-4", title: "GPT-4", kind: "wikipedia" } }));
    const diff = diffRows(local, remote);
    expect(isEmptyDiff(diff)).toBe(true);
    expect(describeDiff(diff)).toBe("+0 ~0 -0");
  });

  it("lists added, changed and removed ids", () => {
    const local = rows(4);
    const remote: PublishRow[] = [
      { ...local[0]! },
      { ...local[1]!, explanation: "an older explanation of this question" },
      { ...local[3]!, questionId: "lab-0099" },
    ];
    const diff = diffRows(local, remote);
    expect(diff).toEqual({ added: ["lab-0002", "lab-0003"], changed: ["lab-0001"], removed: ["lab-0099"] });
    expect(describeDiff(diff)).toBe("+2 ~1 -1");
  });

  it("sees a changed answer, options or difficulty, which the public digest cannot", () => {
    const [a] = rows(1);
    for (const change of [{ answer: "Google" }, { options: ["x", "y", "z", "w"] }, { difficulty: 5 }, { tags: ["new"] }]) {
      expect(diffRows([a!], [{ ...a!, ...change }]).changed).toEqual(["lab-0000"]);
    }
  });
});

describe("packBatches", () => {
  it("packs by serialized size, so short rows need few calls", () => {
    const all = rows(100);
    const batches = packBatches(all, 1_000_000, 100);
    expect(batches).toHaveLength(1);
    const small = packBatches(all, 5_000, 100);
    expect(small.length).toBeGreaterThan(1);
    for (const b of small) expect(Buffer.byteLength(JSON.stringify(b))).toBeLessThanOrEqual(5_000 + 2 * b.length);
    expect(small.flat()).toEqual(all);
  });

  it("caps the row count too", () => {
    expect(packBatches(rows(250), 10_000_000, 100).map((b) => b.length)).toEqual([100, 100, 50]);
  });

  it("sends a single oversize row on its own rather than dropping it", () => {
    const big = { ...rows(1)[0]!, explanation: "x".repeat(2000) };
    expect(packBatches([big, ...rows(2)], 500, 100).map((b) => b.length)).toEqual([1, 1, 1]);
  });

  it("is empty for no rows", () => {
    expect(packBatches([])).toEqual([]);
  });

  it("fits today's whole bank in far fewer calls than 25 rows each", () => {
    const many = bank(800).map(toRow);
    expect(packBatches(many).length).toBeLessThan(800 / 25 / 2);
  });
});

describe("commitLabel", () => {
  it("marks uncommitted work", () => {
    expect(commitLabel("abc1234", false)).toBe("abc1234");
    expect(commitLabel("abc1234", true)).toBe("abc1234-dirty");
  });
});
