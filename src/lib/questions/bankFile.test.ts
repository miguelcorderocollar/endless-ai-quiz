import { describe, expect, it } from "vitest";

import { answerKeyFor, encodeQuestion } from "@/lib/questions/bankCodec";
import {
  adoptableBank,
  MAX_UNDECODABLE_SHARE,
  parseBankFile,
  parseBankFileStrict,
  readBankFile,
} from "@/lib/questions/bankFile";
import { type Question, questionSchema } from "@/lib/questions/schema";

/**
 * The one reader for a bundled bank, shared by the web's bank client and
 * the native app's baked-in asset.
 *
 * The test that matters here is the last one. Both bundles are generated, so a
 * corrupt row can only appear through a hand-edit, a bad merge, or a truncated
 * file — and the failure mode without a schema check is a crash on a question
 * screen, several frames from the cause. Dropping the row is invisible at 272
 * questions; crashing is not.
 */
const good = questionSchema.parse({
  id: "con-9001",
  text: "What does the acronym GPU stand for in graphics hardware?",
  options: [
    "General purpose unit",
    "Graphical processing unit",
    "General processing unit",
    "Graphics processing utility",
  ],
  answer: "Graphical processing unit",
  category: "concepts",
  difficulty: 2,
  explanation:
    "A GPU is a processor built for many small parallel operations rather than one large sequential one, which is why it also trains neural networks.",
  source: { kind: "none" },
  status: "published",
  addedAt: "2026-01-01",
});

/** Rows as the generator writes them: encoded (#105), whatever their content. */
const enc = (rows: object[]) => ({
  questions: rows.map((row) => encodeQuestion(row as Question)),
});

/** `n` distinct good rows. */
const more = (n: number) => Array.from({ length: n }, (_, i) => ({ ...good, id: `con-${9500 + i}` }));

describe("parseBankFile", () => {
  it("returns published rows that parse", () => {
    const parsed = parseBankFile(enc([good]));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.id).toBe("con-9001");
    expect(parsed[0]?.answer).toBe(good.answer);
    expect(parsed[0]?.explanation).toBe(good.explanation);
  });

  it("excludes drafts and reviews: only published ships", () => {
    const draft = { ...good, id: "con-9002", status: "draft" };
    const review = { ...good, id: "con-9003", status: "review" };
    const parsed = parseBankFile(enc([good, draft, review]));
    expect(parsed.map((q) => q.id)).toEqual(["con-9001"]);
  });

  it("drops a row the schema rejects instead of throwing", () => {
    const cases = [
      { ...good, id: "bad-id" }, // id shape
      { ...good, id: "con-9004", options: good.options.slice(0, 3) }, // option count
      { ...good, id: "con-9006", difficulty: 0 }, // difficulty range
      { ...good, id: "con-9007", explanation: "too short" }, // explanation length
      { ...good, id: "con-9008", category: "tech" }, // not a schema key
      { ...good, id: "con-9009", addedAt: "01/01/2026" }, // date shape
      { ...good, id: "con-9010", source: { kind: "blog" } }, // source kind
    ];
    // Strict decodes every row, so the explanation is checked too.
    expect(parseBankFileStrict(enc([good, ...cases])).map((q) => q.id)).toEqual(["con-9001"]);
    // The lazy load checks every stored field but the encoded explanation.
    const lazy = parseBankFile(enc([good, ...cases])).map((q) => q.id);
    expect(lazy).toEqual(["con-9001", "con-9007"]);
  });

  it("drops a row whose answer is not one of its options, strict or lazy (#194)", () => {
    // The schema is only a shape; it never checked the answer against the
    // options. With the answer stored as a key (#105) the reader has to find
    // the option it hashes to. A row it cannot find would read "" and grade
    // every pick wrong with nothing highlighted, so it never reaches `grade()`.
    const stray = { ...good, id: "con-9011", answer: "None of these" };
    const file = enc([...more(30), stray]);
    expect(parseBankFileStrict(file)).toHaveLength(30);
    const lazy = parseBankFile(file);
    expect(lazy).toHaveLength(30);
    expect(lazy.some((q) => q.id === "con-9011")).toBe(false);
    expect(lazy.every((q) => q.options.includes(q.answer))).toBe(true);
    // Alone, it is a bank of one that cannot grade, so there is nothing to play.
    expect(parseBankFile(enc([stray]))).toEqual([]);
  });

  it("counts the rows it drops and says when it refused the file", () => {
    const stray = { ...good, id: "con-9011", answer: "None of these" };
    expect(readBankFile(enc([...more(30), stray]))).toMatchObject({ undecodable: 1, rejected: false });
    expect(readBankFile(enc([good, stray]))).toMatchObject({ undecodable: 1, rejected: true });
  });

  it("drops a plain row: the bank file is always encoded", () => {
    expect(parseBankFile({ questions: [good] })).toEqual([]);
  });

  it("degrades to an empty bank rather than throwing on a mangled file", () => {
    for (const file of [null, undefined, {}, { questions: "nope" }, { questions: null }, 7]) {
      expect(parseBankFile(file)).toEqual([]);
    }
  });

  it("keeps the order it was given, so the bundle is a stable file", () => {
    const a = { ...good, id: "con-9010" };
    const b = { ...good, id: "con-9009" };
    expect(parseBankFile(enc([a, b])).map((q) => q.id)).toEqual([
      "con-9010",
      "con-9009",
    ]);
  });
});

describe("a bank encoded under a different key scheme (#194)", () => {
  /** Rows as another scheme would write them: same shape, keys that match no option. */
  const otherScheme = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const id = `con-${9100 + i}`;
      const row = encodeQuestion({ ...good, id });
      return { ...row, answerKey: answerKeyFor(id + "|other-separator", good.answer) };
    });
  /** A bank of `n` good rows, `bad` of which are undecodable. */
  const bank = (n: number, bad: number) => {
    const rows = Array.from({ length: n }, (_, i) => encodeQuestion({ ...good, id: `con-${9100 + i}` }));
    return { questions: rows.map((r, i) => (i < bad ? { ...r, answerKey: "0".repeat(64) } : r)) };
  };

  it("is rejected as a whole, not played", () => {
    const file = { questions: otherScheme(40) };
    expect(parseBankFile(file)).toEqual([]);
    expect(readBankFile(file)).toMatchObject({ undecodable: 40, rejected: true });
  });

  it("is refused by the adoption gates too, so it is neither stored nor swapped in", () => {
    const current = { version: "aaaaaaaaaaaa", generatedAt: "2026-06-01T00:00:00.000Z" };
    const file = {
      version: "bbbbbbbbbbbb",
      generatedAt: "2026-07-01T00:00:00.000Z",
      count: 40,
      questions: otherScheme(40),
    };
    expect(adoptableBank(current, file)).toBeNull();
    expect(adoptableBank(current, file, parseBankFile)).toBeNull();
  });

  it("is told apart from a few bad rows by the threshold", () => {
    expect(MAX_UNDECODABLE_SHARE).toBe(0.05);
    // 2 of 40 is exactly 5%: not over it, so the two rows go and the rest play.
    expect(parseBankFile(bank(40, 2))).toHaveLength(38);
    // 3 of 40 is 7.5%: over, so the whole file goes.
    expect(parseBankFile(bank(40, 3))).toEqual([]);
    // A single row that fails is a whole bank of one failing.
    expect(parseBankFile(bank(1, 1))).toEqual([]);
  });
});

describe("adoptableBank", () => {
  const current = { version: "aaaaaaaaaaaa", generatedAt: "2026-06-01T00:00:00.000Z" };
  const file = (over: Record<string, unknown> = {}) => ({
    version: "bbbbbbbbbbbb",
    generatedAt: "2026-07-01T00:00:00.000Z",
    count: 1,
    questions: [encodeQuestion(good)],
    ...over,
  });

  it("adopts a newer, different, fully valid bank", () => {
    expect(adoptableBank(current, file())?.map((q) => q.id)).toEqual([good.id]);
  });

  it("refuses the same version", () => {
    expect(adoptableBank(current, file({ version: current.version }))).toBeNull();
  });

  it("refuses an older or equal timestamp", () => {
    expect(adoptableBank(current, file({ generatedAt: current.generatedAt }))).toBeNull();
    expect(adoptableBank(current, file({ generatedAt: "2026-01-01T00:00:00.000Z" }))).toBeNull();
  });

  it("refuses a bank with any invalid row, a wrong count or no meta", () => {
    const broken = { ...encodeQuestion(good), answerKey: "nope" };
    expect(adoptableBank(current, file({ questions: [encodeQuestion(good), broken], count: 2 }))).toBeNull();
    expect(adoptableBank(current, file({ count: 5 }))).toBeNull();
    expect(adoptableBank(current, file({ questions: [], count: 0 }))).toBeNull();
    expect(adoptableBank(current, file({ generatedAt: "not a date" }))).toBeNull();
    expect(adoptableBank(current, { questions: [encodeQuestion(good)] })).toBeNull();
    expect(adoptableBank(current, null)).toBeNull();
  });

  it("refuses a plain (unencoded) bank", () => {
    expect(adoptableBank(current, file({ questions: [good] }))).toBeNull();
  });
});
