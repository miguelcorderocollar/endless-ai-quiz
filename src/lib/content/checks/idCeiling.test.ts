import { describe, expect, it } from "vitest";

import { DONE_IDS_MAX } from "../../questions/limits";
import { checkIdCeiling, issuedIdBound } from "./idCeiling";
import { bank, question } from "./fixtures";

const ids = (...list: string[]) => list.map((id) => question({ id }));

describe("issuedIdBound", () => {
  it("sums the highest number per prefix, so gaps from deleted ids still count", () => {
    expect(issuedIdBound(ids("lab-0001", "lab-0040", "hst-0007", "hst-0002"))).toBe(47);
  });

  it("ignores ids outside the prefix-number shape", () => {
    expect(issuedIdBound(ids("lab-0003", "weird"))).toBe(3);
  });
});

describe("checkIdCeiling", () => {
  it("passes a bank well under the ceiling", () => {
    expect(checkIdCeiling(bank(50))).toEqual([]);
  });

  it("warns past 80% and errors at the ceiling", () => {
    expect(checkIdCeiling(ids("lab-0079"), 100)).toEqual([]);
    expect(checkIdCeiling(ids("lab-0080"), 100)).toMatchObject([{ level: "warn", rule: "id-ceiling", id: "corpus" }]);
    const [finding] = checkIdCeiling(ids("lab-0060", "hst-0040"), 100);
    expect(finding).toMatchObject({ level: "error", rule: "id-ceiling" });
    expect(finding!.message).toContain("100 ids issued");
  });

  it("defaults to the rollup's DONE_IDS_MAX", () => {
    const at = `lab-${DONE_IDS_MAX}`;
    expect(checkIdCeiling(ids(at))).toMatchObject([{ level: "error" }]);
  });
});
