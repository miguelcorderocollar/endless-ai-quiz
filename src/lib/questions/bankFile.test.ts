import { describe, expect, it } from "vitest";

import { answerKeyFor, encodeQuestion } from "@/lib/questions/bankCodec";
import {
  adoptableBank,
  KEY_SAMPLE_SIZE,
  MAX_SAMPLE_FAILURE_SHARE,
  parseBankFile,
  parseBankFileStrict,
  readBankFile,
} from "@/lib/questions/bankFile";
import { drawPage, firstQuestion, grade, nextQuestion, seededRandom } from "@/lib/quiz/core";
import { playableBank } from "@/lib/quiz/localDraw";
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
const more = (n: number) => Array.from({ length: n }, (_, i) => ({ ...good, id: `con-${1000 + i}` }));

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

  it("strict parse drops a row whose answer is not one of its options", () => {
    // The schema is only a shape; it never checked the answer against the
    // options. With the answer stored as a key (#105) the strict decoder has
    // to find the option it hashes to, so a row that cannot be graded is
    // refused by the gates (adoption, the committed asset). The lazy load path
    // resolves an answer only when read (#155): it refuses a bank whose sampled
    // keys fail, and keeps a stray row for the draw to skip ("an undecodable
    // row" below).
    const stray = { ...good, id: "con-9011", answer: "None of these" };
    expect(parseBankFileStrict(enc([stray]))).toEqual([]);
    expect(parseBankFileStrict(enc([...more(30), stray]))).toHaveLength(30);
    expect(parseBankFile(enc([...more(30), stray]))).toHaveLength(31);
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
    more(n).map((q) => ({
      ...encodeQuestion(q),
      answerKey: answerKeyFor(q.id + "|other-separator", q.answer),
    }));
  /** A bank of `n` good rows, `bad` of them (the first ones) with a key that matches nothing. */
  const withBad = (n: number, bad: number) => ({
    questions: more(n).map((q, i) => {
      const row = encodeQuestion(q);
      return i < bad ? { ...row, answerKey: "0".repeat(64) } : row;
    }),
  });

  it("is rejected as a whole, not played", () => {
    for (const n of [1, 5, 40, 1000]) {
      const file = { questions: otherScheme(n) };
      expect(parseBankFile(file)).toEqual([]);
      expect(readBankFile(file)).toMatchObject({ failed: Math.min(n, KEY_SAMPLE_SIZE), rejected: true });
    }
  });

  it("checks a bounded sample, not every row, so loading stays lazy", () => {
    expect(readBankFile({ questions: otherScheme(1000) }).sampled).toBe(KEY_SAMPLE_SIZE);
    expect(readBankFile({ questions: otherScheme(5) }).sampled).toBe(5);
  });

  it("spreads the sample across the whole bank, tail included", () => {
    // 48 rows, the last 28 bad. A sample of just the first 32 would see 12 bad
    // and let the file through; a spread one sees 18 of 32 and refuses it.
    const rows = more(48).map((q, i) => {
      const row = encodeQuestion(q);
      return i >= 20 ? { ...row, answerKey: "0".repeat(64) } : row;
    });
    expect(readBankFile({ questions: rows })).toMatchObject({ sampled: 32, failed: 18, rejected: true });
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

  it("is told apart from a few bad rows: one or two bad rows still load", () => {
    expect(MAX_SAMPLE_FAILURE_SHARE).toBe(0.5);
    expect(parseBankFile(withBad(40, 1))).toHaveLength(40);
    expect(parseBankFile(withBad(40, 2))).toHaveLength(40);
    expect(parseBankFile(withBad(1000, 2))).toHaveLength(1000);
    // A bank of two with one bad row is half, which is not over half.
    expect(parseBankFile(withBad(2, 1))).toHaveLength(2);
  });
});

describe("an undecodable row (#194)", () => {
  // The row is kept by the lazy load (no hashing at launch, #155) and must
  // never reach `grade()`: every draw skips it.
  const stray = { ...good, id: "con-9011", answer: "None of these" };
  const file = enc([...more(30), stray]);
  const bank = parseBankFile(file);

  it("loads, with an empty answer that would grade every pick wrong", () => {
    const loaded = bank.find((q) => q.id === "con-9011");
    expect(loaded?.answer).toBe("");
    expect(grade(loaded!, loaded!.options[0]!).correct).toBe(false);
  });

  it("is never drawn, by any of the three draws, whatever the seed", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = seededRandom(seed);
      const ctx = { seen: new Set<string>(), categories: new Set<string>(), rating: seed % 2 ? null : 1000 };
      expect(nextQuestion(bank, ctx, random)?.id).not.toBe("con-9011");
      expect(firstQuestion(bank, random)?.id).not.toBe("con-9011");
      const page = drawPage(bank, ctx, 31, random);
      expect(page).toHaveLength(30);
      expect(page.map((q) => q.id)).not.toContain("con-9011");
    }
  });

  it("leaves nothing to play when it is the only row left, instead of grading it", () => {
    const left = playableBank(bank, {
      done: bank.filter((q) => q.id !== "con-9011").map((q) => q.id),
      categories: new Set(),
    });
    expect(left.map((q) => q.id)).toEqual(["con-9011"]);
    expect(firstQuestion(left, Math.random)).toBeNull();
  });

  it("does not make the draw decode the rest of the bank", () => {
    // Only the drawn question is decoded: the answer of an untouched row is
    // still a lazy getter after a draw.
    const fresh = parseBankFile(enc(more(50)));
    const picked = nextQuestion(fresh, { seen: new Set(), categories: new Set(), rating: null }, seededRandom(3));
    const desc = (q: (typeof fresh)[number]) => Object.getOwnPropertyDescriptor(q, "answer")!;
    expect(fresh.filter((q) => !("get" in desc(q))).map((q) => q.id)).toEqual([picked!.id]);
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
