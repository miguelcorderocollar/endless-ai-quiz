import { describe, expect, it } from "vitest";

import { formatCount, formatDelta } from "./firstRun";

describe("formatCount", () => {
  it("groups thousands the same on server and client", () => {
    expect(formatCount(1035)).toBe("1,035");
    expect(formatCount(763)).toBe("763");
  });
});

describe("formatDelta", () => {
  it("signs a gain, a loss and a draw", () => {
    expect(formatDelta(12)).toBe("+12");
    expect(formatDelta(-18)).toBe("−18");
    expect(formatDelta(0)).toBe("±0");
  });
});
