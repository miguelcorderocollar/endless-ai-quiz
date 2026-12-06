import { describe, expect, it } from "vitest";

import { question } from "./fixtures";
import { checkVolatility } from "./volatility";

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

  it("is quiet for a timeless question", () => {
    expect(checkVolatility(question())).toEqual([]);
  });
});
