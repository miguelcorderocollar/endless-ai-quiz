import { describe, expect, it } from "vitest";

import { parseBankSize } from "./bankSize";

describe("parseBankSize", () => {
  it("reads the count the build exports", () => {
    expect(parseBankSize("1035")).toBe(1035);
  });

  it("is null when the build exported nothing or nonsense", () => {
    expect(parseBankSize(undefined)).toBeNull();
    expect(parseBankSize("")).toBeNull();
    expect(parseBankSize("abc")).toBeNull();
    expect(parseBankSize("0")).toBeNull();
    expect(parseBankSize("12.5")).toBeNull();
  });
});
