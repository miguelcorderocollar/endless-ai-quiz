import { describe, expect, it } from "vitest";

import { question } from "./fixtures";
import { checkVolatility, recentYears } from "./volatility";

describe("checkVolatility", () => {
  it("warns on time-sensitive wording", () => {
    const q = question({ text: "Which lab currently leads the benchmark table?" });
    expect(checkVolatility(q).map((f) => [f.level, f.rule])).toEqual([
      ["warn", "volatility"],
    ]);
    expect(checkVolatility(q)[0]!.message).toContain('"currently"');
  });

  it("warns on a recent year the explanation does not date, and not when it does", () => {
    const bare = question({ text: "Which lab shipped a model in 2025?", explanation: "It shipped near the end of last year." });
    expect(checkVolatility(bare).map((f) => f.rule)).toEqual(["recency"]);
    const dated = question({ text: "Which lab shipped a model in 2025?", explanation: "It shipped on 3 March 2025." });
    expect(checkVolatility(dated)).toEqual([]);
  });

  it("derives the recent years from the current one, so 2027 is caught once it is 2027", () => {
    expect(recentYears(new Date("2026-12-06"))).toEqual([2024, 2025, 2026]);
    expect(recentYears(new Date("2027-01-02"))).toEqual([2025, 2026, 2027]);
    const q = question({ text: "Which lab shipped a model in 2027?", explanation: "It shipped near the end of the year." });
    expect(checkVolatility(q, new Date("2026-12-06"))).toEqual([]);
    expect(checkVolatility(q, new Date("2027-03-01")).map((f) => f.rule)).toEqual(["recency"]);
    const old = question({ text: "Which lab shipped a model in 2024?", explanation: "It shipped near the end of the year." });
    expect(checkVolatility(old, new Date("2027-03-01"))).toEqual([]);
  });

  it("is quiet for a timeless question", () => {
    expect(checkVolatility(question())).toEqual([]);
  });
});
