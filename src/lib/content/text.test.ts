import { describe, expect, it } from "vitest";

import { containsTerm, normalize } from "./text";

const has = (haystack: string, term: string) => containsTerm(normalize(haystack), normalize(term));

describe("containsTerm", () => {
  it("matches whole words and phrases, around punctuation", () => {
    expect(has("Published in 2017 by Google.", "2017")).toBe(true);
    expect(has("GPT-4 is a model", "GPT")).toBe(true);
    expect(has("OpenAI's model", "OpenAI")).toBe(true);
    expect(has("made by Open AI today", "open ai")).toBe(true);
    expect(has("written in C++ and Rust", "C++")).toBe(true);
    expect(has("the .NET runtime", ".NET")).toBe(true);
  });

  it("does not match inside a longer word or number", () => {
    expect(has("It cost 120170 dollars", "2017")).toBe(false);
    expect(has("Many transformers exist", "Transformer")).toBe(false);
    expect(has("the organization", "gan")).toBe(false);
    expect(has("version 2017a", "2017")).toBe(false);
  });

  it("folds case and accents like normalize, and never matches the empty term", () => {
    expect(has("Café Zero opened", "cafe zero")).toBe(true);
    expect(containsTerm("anything", "")).toBe(false);
  });

  it("treats regex characters in the term literally", () => {
    expect(has("a (b) c", "(b)")).toBe(true);
    expect(has("axb", "a.b")).toBe(false);
  });
});
