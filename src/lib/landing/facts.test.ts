import { describe, expect, it } from "vitest";

import { CATEGORIES } from "../questions/categories";
import type { Question } from "../questions/schema";
import { lede } from "./copy";
import { EMPTY_LANDING_FACTS, buildLandingFacts, parseLandingFacts } from "./facts";

function question(id: string, over: Partial<Question> = {}): Question {
  return {
    id,
    text: "Which field studies systems that learn from data?",
    options: ["Machine learning", "Typography", "Cartography", "Etching"],
    answer: "Machine learning",
    category: "concepts",
    tags: [],
    difficulty: 2,
    explanation: "Machine learning is the study of systems that improve from data.",
    source: { kind: "wikipedia", title: "Machine learning", label: "Wikipedia" },
    answerAliases: [],
    status: "published",
    addedAt: "2026-01-01",
    ...over,
  };
}

describe("landing facts", () => {
  const bank = [
    question("con-0001"),
    question("con-0002", { source: { kind: "none" } }),
    question("hst-0001", { category: "history" }),
    question("hst-0002", { category: "history", status: "draft" }),
  ];

  it("counts published questions, sources and every category", () => {
    const facts = buildLandingFacts(bank, []);
    expect(facts.count).toBe(3);
    expect(facts.sourced).toBe(2);
    expect(facts.categories.map((c) => c.key)).toEqual(CATEGORIES.map((c) => c.key));
    expect(facts.categories.find((c) => c.key === "concepts")?.count).toBe(2);
    expect(facts.categories.find((c) => c.key === "history")?.count).toBe(1);
    expect(facts.categories.find((c) => c.key === "papers")?.count).toBe(0);
  });

  it("takes the samples in the order asked, skipping an id that left the bank or is unpublished", () => {
    const facts = buildLandingFacts(bank, ["hst-0001", "gone-0001", "hst-0002", "con-0001"]);
    expect(facts.samples.map((q) => q.id)).toEqual(["hst-0001", "con-0001"]);
  });

  it("survives the trip through the env var", () => {
    const facts = buildLandingFacts(bank, ["con-0001"]);
    expect(parseLandingFacts(JSON.stringify(facts))).toEqual(facts);
  });

  it("falls back to empty facts on a missing or malformed value", () => {
    for (const raw of [undefined, "", "{", "null", "[]", '{"count":"12"}']) {
      expect(parseLandingFacts(raw)).toEqual(EMPTY_LANDING_FACTS);
    }
  });

  it("drops a sample that is not a valid question and clamps the sourced count", () => {
    const facts = parseLandingFacts(
      JSON.stringify({ count: 2, sourced: 9, categories: [], samples: [{ id: "con-0001" }, question("con-0002")] }),
    );
    expect(facts.sourced).toBe(2);
    expect(facts.samples.map((q) => q.id)).toEqual(["con-0002"]);
  });

  it("the copy reads properly with and without a count", () => {
    expect(lede(buildLandingFacts(bank, []))).toMatch(/^3 curated questions/);
    expect(lede(EMPTY_LANDING_FACTS)).toMatch(/^Curated questions/);
  });
});

describe("the share origin", () => {
  it("is the production domain in production and the branch URL on a preview", async () => {
    const { siteOrigin } = await import("./metadata");
    expect(
      siteOrigin({ VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "quiz.example", VERCEL_URL: "x.example" }).href,
    ).toBe("https://quiz.example/");
    expect(siteOrigin({ VERCEL_ENV: "preview", VERCEL_BRANCH_URL: "branch.example", VERCEL_URL: "x.example" }).href).toBe(
      "https://branch.example/",
    );
    expect(siteOrigin({}).href).toBe("http://localhost:3000/");
  });
});
