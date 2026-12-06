import { describe, expect, it } from "vitest";
import { z } from "zod";

import { encodeQuestion } from "@/lib/questions/bankCodec";
import { parseBankRow, parseQuestion } from "@/lib/questions/rowCheck";
import { questionSchema, sourceSchema } from "@/lib/questions/schema";
import { readContentBank } from "./read";

/**
 * `rowCheck.ts` is the browser's zod-free twin of `questionSchema` (#71). These
 * tests are what keep the two the same: every shape of input goes through both,
 * and the answers are compared, not hand-written. A rule changed in `schema.ts`
 * and not in `rowCheck.ts` (or the reverse) fails here.
 */

/** What zod makes of `raw`: the parsed value, or null. */
const viaZod = (raw: unknown) => {
  const r = questionSchema.safeParse(raw);
  return r.success ? r.data : null;
};

/** The same schema as the old `bankRowSchema` in `bankFile.ts`, which this replaced. */
const bankRowSchema = questionSchema
  .omit({ answer: true, explanation: true, answerAliases: true })
  .extend({ answerKey: z.string().regex(/^[0-9a-f]{64}$/), explanationEnc: z.string().min(1) });
const bankRowViaZod = (raw: unknown) => {
  const r = bankRowSchema.safeParse(raw);
  return r.success ? r.data : null;
};

const { questions: bank } = readContentBank();
const base = bank.find((q) => q.source.kind === "wikipedia")!;
const urlBase = bank.find((q) => q.source.kind === "url");
const noneBase = bank.find((q) => q.source.kind === "none");

const repeat = (n: number, c = "a") => c.repeat(n);

/** Values to try for each field: both sides of every bound, wrong types, absence. */
const WRONG_TYPES = [null, undefined, 0, 1, 4, 1.5, true, "", "x", [], {}, [1], NaN, Infinity];
const CANDIDATES: Record<string, unknown[]> = {
  id: ["con-0001", "CON-0001", "con-001", "con-00012", "co-0001", "con_0001", "con-0001\n", " con-0001", "ééé-0001"],
  text: [
    repeat(9), repeat(10), repeat(400), repeat(401),
    "😀".repeat(5), "😀".repeat(9), "😀".repeat(10), "😀".repeat(400), "😀".repeat(401), "😀".repeat(200), "😀".repeat(201),
    "\ud83d".repeat(10), "\ude00".repeat(9), "\ud83d\ude00".repeat(4) + "\ud83d",
  ],
  options: [
    ["a", "b", "c", "d"],
    ["a", "b", "c", "😀".repeat(120)],
    ["a", "b", "c", "😀".repeat(121)],
    ["a", "b", "c"],
    ["a", "b", "c", "d", "e"],
    ["a", "b", "c", ""],
    ["a", "b", "c", repeat(120)],
    ["a", "b", "c", repeat(121)],
    ["a", "b", "c", 4],
    ["a", "b", "c", null],
  ],
  answer: [repeat(1), repeat(500), "😀"],
  category: ["history", "open-source", "memes", "tech", "History", "", "technology "],
  tags: [[], ["a"], ["a", "b", "c", "d", "e", "f"], ["a", "b", "c", "d", "e", "f", "g"], [""], ["a", 1], "a"],
  difficulty: [1, 2, 5, 0, 6, 3.5, -1, "3", 1e300, -0],
  explanation: [repeat(19), repeat(20), repeat(600), repeat(601), "😀".repeat(19), "😀".repeat(20), "😀".repeat(600), "😀".repeat(601), "😀".repeat(10)],
  source: [
    { kind: "none" },
    { kind: "none", extra: 1 },
    { kind: "wikipedia", title: "T", label: "L" },
    { kind: "wikipedia", title: "", label: "L" },
    { kind: "wikipedia", title: "T" },
    { kind: "wikipedia", title: "T", label: "" },
    { kind: "url", url: "https://example.com/a", label: "L" },
    { kind: "url", url: "  https://example.com/a  ", label: "L" },
    { kind: "url", url: "https://exa\nmple.com/\ta", label: "L" },
    { kind: "url", url: "http:example.com", label: "L" },
    { kind: "url", url: "example.com", label: "L" },
    { kind: "url", url: "", label: "L" },
    { kind: "url", url: "mailto:a@b.c", label: "L" },
    { kind: "url", url: "javascript:alert(1)", label: "L" },
    { kind: "url", url: "https://", label: "L" },
    { kind: "url", url: "https://example.com", label: "" },
    { kind: "url", url: 5, label: "L" },
    { kind: "other" },
    { kind: 1 },
    {},
  ],
  answerAliases: [[], ["a"], Array.from({ length: 8 }, () => "a"), Array.from({ length: 9 }, () => "a"), [""], [3]],
  status: ["draft", "review", "published", "rejected", "archived", "Published", ""],
  addedAt: ["2026-01-01", "2026-1-1", "2026-01-011", "2026-01-01 ", "01-01-2026", "9999-99-99", "2026-01-01\n"],
};

const FIELDS = Object.keys(CANDIDATES);

/** Every single-field variant of `row`: a candidate, a wrong type, or the field gone. */
function variants(row: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const field of FIELDS) {
    for (const value of [...(CANDIDATES[field] ?? []), ...WRONG_TYPES]) out.push({ ...row, [field]: value });
    const without = { ...row };
    delete without[field];
    out.push(without);
  }
  out.push({ ...row, extra: "kept?" }, { ...row, tags: undefined, answerAliases: undefined });
  return out;
}

/** Every key of a zod object schema, sorted. */
const keysOf = (schema: { shape: Record<string, unknown> }) => Object.keys(schema.shape).sort();

const NOT_OBJECTS = [null, undefined, 0, "", "x", [], [base], true, () => 1];

/**
 * The value comparisons below only exercise the fields they know about. These
 * pin the schema's structure, so a field added to, removed from or renamed in
 * zod fails here until `rowCheck.ts` and the candidates follow.
 */
describe("rowCheck covers every field of the schema", () => {
  it("has a candidate list for exactly the keys of questionSchema", () => {
    expect(FIELDS.slice().sort()).toEqual(keysOf(questionSchema));
  });

  it("covers exactly the keys of each source kind", () => {
    const kinds = Object.fromEntries(
      sourceSchema.options.map((option) => [(option.shape.kind as { value: string }).value, keysOf(option)]),
    );
    expect(kinds).toEqual({
      wikipedia: ["kind", "label", "title"],
      url: ["kind", "label", "url"],
      none: ["kind"],
    });
    // Each kind is in the candidates, so the value checks reach it.
    const exercised = new Set((CANDIDATES.source as { kind?: unknown }[]).map((s) => s.kind));
    for (const kind of Object.keys(kinds)) expect(exercised.has(kind)).toBe(true);
  });

  it("returns exactly the keys of questionSchema, and of the bank row schema", () => {
    expect(Object.keys(parseQuestion(base)!).sort()).toEqual(keysOf(questionSchema));
    expect(Object.keys(parseBankRow(encodeQuestion(base))!).sort()).toEqual(keysOf(bankRowSchema));
    // The bank row schema is the question's keys minus the plain answer fields plus the two encoded ones.
    expect(keysOf(bankRowSchema)).toEqual(
      [...keysOf(questionSchema).filter((k) => !["answer", "explanation", "answerAliases"].includes(k)), "answerKey", "explanationEnc"].sort(),
    );
  });

  it("returns arrays of its own, not the caller's", () => {
    const raw = JSON.parse(JSON.stringify(base)) as typeof base;
    const parsed = parseQuestion(raw)!;
    expect(parsed.options).toEqual(raw.options);
    expect(parsed.options).not.toBe(raw.options);
    expect(parsed.tags).not.toBe(raw.tags);
    expect(parsed.answerAliases).not.toBe(raw.answerAliases);
    const row = encodeQuestion(base);
    expect(parseBankRow(row)!.options).not.toBe(row.options);
  });
});

describe("rowCheck matches questionSchema", () => {
  it("returns the same question for every row of the content bank", () => {
    expect(bank.length).toBeGreaterThan(100);
    for (const q of bank) {
      expect(parseQuestion(q)).toEqual(viaZod(q));
      expect(parseQuestion(q)).not.toBeNull();
    }
  });

  it("agrees on every single-field variant of a question, valid or not", () => {
    let accepted = 0;
    let refused = 0;
    for (const root of [base, urlBase, noneBase].filter(Boolean)) {
      for (const v of variants(root as unknown as Record<string, unknown>)) {
        const expected = viaZod(v);
        expect(parseQuestion(v), JSON.stringify(v)).toEqual(expected);
        if (expected) accepted++;
        else refused++;
      }
    }
    // The generator really covers both outcomes.
    expect(accepted).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(200);
  });

  it("drops unknown keys and fills the defaults, like zod", () => {
    const raw = { ...base, extra: 1, tags: undefined, answerAliases: undefined, status: undefined };
    const parsed = parseQuestion(raw);
    expect(parsed).toEqual(viaZod(raw));
    expect(parsed).toMatchObject({ tags: [], answerAliases: [], status: "draft" });
    expect(parsed).not.toHaveProperty("extra");
  });

  it("refuses anything that is not an object", () => {
    for (const v of NOT_OBJECTS) {
      expect(parseQuestion(v)).toBeNull();
      expect(viaZod(v)).toBeNull();
      expect(parseBankRow(v)).toBeNull();
    }
  });

  it("keeps every source's own fields only", () => {
    for (const source of CANDIDATES.source!) {
      const raw = { ...base, source };
      expect(parseQuestion(raw)).toEqual(viaZod(raw));
    }
  });
});

describe("parseBankRow matches the bank row schema bankFile.ts used before", () => {
  const encoded = bank.map((q) => encodeQuestion(q));

  it("returns the same row for every encoded row of the content bank", () => {
    for (const row of encoded) {
      expect(parseBankRow(row)).toEqual(bankRowViaZod(row));
      expect(parseBankRow(row)).not.toBeNull();
    }
  });

  it("agrees on every single-field variant of a row, valid or not", () => {
    const sample = encodeQuestion(base);
    const keyCandidates = [sample.answerKey, repeat(64, "f"), repeat(64, "F"), repeat(63, "a"), repeat(65, "a"), repeat(64, "g"), "", sample.answerKey + "\n"];
    let accepted = 0;
    let refused = 0;
    const cases = [
      ...variants(sample as unknown as Record<string, unknown>),
      ...keyCandidates.flatMap((k) => [{ ...sample, answerKey: k }]),
      ...[undefined, "", "x", 3].map((e) => ({ ...sample, explanationEnc: e })),
      // A plain question is not a bank row: no key, no encoded explanation.
      base,
      { ...sample, answer: "kept?" },
    ];
    for (const raw of cases) {
      const expected = bankRowViaZod(raw);
      expect(parseBankRow(raw), JSON.stringify(raw)).toEqual(expected);
      if (expected) accepted++;
      else refused++;
    }
    expect(accepted).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(100);
  });
});
