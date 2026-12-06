import { z } from "zod";

import { type BankRow, decodeRow, lazyQuestion, revealAnswer } from "./bankCodec";
import { questionSchema, type Question } from "./schema";

/**
 * The one reader for a bundled bank file, shared by the web app's
 * bank client (`bankClient.ts`, which fetches `public/bank.json`) and the native
 * app's baked-in bank (`apps/mobile/src/lib/localBank.ts`, which imports
 * `assets/bank.json`).
 *
 * Both sides therefore agree on what a bundle is and, more importantly, on how
 * a row is judged: a full `questionSchema` parse, not a shape check. A corrupt
 * row (wrong option count, answer outside the options, non-numeric difficulty)
 * would crash a question screen or poison the Elo math downstream, so it is
 * dropped here, once, rather than in each app. The bank is hundreds of
 * questions; losing one broken row is invisible, which is why skipping beats
 * throwing. A row whose answer key matches none of its options is the one fault
 * the lazy load cannot see row by row (#194): a sample of keys catches a whole
 * bank written under another scheme, and the draw skips a stray row.
 */

/**
 * What `bank.json` holds (#105). `version` is a content hash, so it says
 * whether two banks differ but not which is newer; `generatedAt` (ISO time)
 * orders them. Rows are encoded (`bankCodec.ts`): no plain answer.
 */
export type BankBundle = {
  version: string;
  generatedAt: string;
  count: number;
  questions: BankRow[];
};

/** The parts of a bundle that identify it, for the adoption rule. */
export type BankMeta = { version: string; generatedAt: string };

export type BankFile = {
  version?: unknown;
  count?: unknown;
  questions?: unknown;
};

/**
 * How many rows `parseBankFile` decodes to tell a bank that is keyed the way
 * this code expects from one that is not (#194): up to this many, spread evenly
 * through the published rows, so the choice is the same on every launch. About
 * 130 hashes, a few milliseconds even without a JIT.
 */
export const KEY_SAMPLE_SIZE = 32;

/**
 * The share of sampled rows that may fail to decode before the whole file is
 * refused (#194). A bank written under another `answerKey` scheme (a changed
 * hash or separator, served stale by the service worker next to a newer
 * decoder) fails on every row: the sample sits at 100%. A hand-edit or a merge
 * slip breaks a few rows out of a thousand, so the sample is nearly always
 * clean and at worst a small fraction. A half is far from both, so no
 * realistic bank is close to the line. The few bad rows that pass are dropped
 * at the draw (`hasDecodableAnswer`), never graded.
 */
export const MAX_SAMPLE_FAILURE_SHARE = 0.5;

/** What a read of a bundle found, for the loaders and the tests. */
export type BankReport = {
  questions: Question[];
  /** Rows whose answer key was checked against their options. */
  sampled: number;
  /** Of those, how many matched none of the options. */
  failed: number;
  /** True when too many sampled rows failed and the file was refused whole. */
  rejected: boolean;
};

/**
 * The questions in a bundle that survive the schema, published only. Anything
 * that is not an array of rows yields an empty bank, so a truncated or
 * hand-mangled asset degrades to "no offline play" instead of a crash. So does
 * a file whose answer keys do not decode (`KEY_SAMPLE_SIZE`,
 * `MAX_SAMPLE_FAILURE_SHARE`).
 *
 * Rows stay lazy (`lazyQuestion`): their answers are not resolved here, so a
 * single undecodable row is not caught at load but when it is drawn, where the
 * shared draw skips it. Decoding every row up front costs about three times
 * the whole parse on a phone without a JIT (#155).
 */
export function parseBankFile(file: unknown): Question[] {
  return readBankFile(file).questions;
}

/** `parseBankFile` with the key check's counts, so a caller can say why a bank is empty. */
export function readBankFile(file: unknown): BankReport {
  const rows = (file as BankFile | null)?.questions;
  if (!Array.isArray(rows)) return { questions: [], sampled: 0, failed: 0, rejected: false };
  const kept: BankRowParsed[] = [];
  for (const row of rows) {
    const parsed = bankRowSchema.safeParse(row);
    if (parsed.success && parsed.data.status === "published") kept.push(parsed.data);
  }
  // Evenly spread whatever the size: row i of the sample is at i * n / 32, so the
  // tail of the bank is covered as well as the head. A bank of 32 or fewer is
  // checked whole.
  const sampled = Math.min(kept.length, KEY_SAMPLE_SIZE);
  let failed = 0;
  for (let i = 0; i < sampled; i++) {
    if (revealAnswer(kept[Math.floor((i * kept.length) / sampled)]!) === null) failed++;
  }
  if (failed > sampled * MAX_SAMPLE_FAILURE_SHARE) {
    return { questions: [], sampled, failed, rejected: true };
  }
  return { questions: kept.map(lazyQuestion), sampled, failed, rejected: false };
}

/**
 * A stored row's shape, checked without decoding it: the load path's check.
 * The answer and explanation are resolved lazily (`lazyQuestion`), so loading
 * the bank costs a schema pass and the key sample (`KEY_SAMPLE_SIZE` rows), not
 * a hash for every row.
 */
const bankRowSchema = questionSchema
  .omit({ answer: true, explanation: true, answerAliases: true })
  .extend({
    answerKey: z.string().regex(/^[0-9a-f]{64}$/),
    explanationEnc: z.string().min(1),
  });

type BankRowParsed = z.infer<typeof bankRowSchema>;

/**
 * Every row decoded and checked in full, answer and explanation included: the
 * gate for a bank this code did not just generate (the app's remote refresh)
 * and for the committed native asset. Slower than `parseBankFile`, which is why
 * the launch path does not use it.
 */
export function parseBankFileStrict(file: unknown): Question[] {
  const rows = (file as BankFile | null)?.questions;
  if (!Array.isArray(rows)) return [];
  return parsePublishedRows(rows.map(decodeRow));
}

/**
 * Plain (not encoded) rows that survive the schema, published only: the
 * generator's read of `content/questions`, and the last step of
 * `parseBankFileStrict` once the encoding is undone.
 */
export function parsePublishedRows(rows: readonly unknown[]): Question[] {
  const out: Question[] = [];
  for (const row of rows) {
    const parsed = questionSchema.safeParse(row);
    if (parsed.success && parsed.data.status === "published") {
      out.push(parsed.data);
    }
  }
  return out;
}

/** The version and timestamp of a bundle, or null when it carries neither. */
export function bankMeta(file: unknown): BankMeta | null {
  const f = file as { version?: unknown; generatedAt?: unknown } | null;
  if (!f || typeof f.version !== "string" || typeof f.generatedAt !== "string") return null;
  if (Number.isNaN(Date.parse(f.generatedAt))) return null;
  return { version: f.version, generatedAt: f.generatedAt };
}

/**
 * Whether a fetched bank should replace the one in use (the app's remote
 * refresh, #105). Only when it is a different version, generated later, and
 * every row it claims survives the schema: a truncated or half-corrupt file is
 * refused whole, so a bad deploy cannot shrink anyone's bank. Returns the
 * parsed questions when it should, null otherwise.
 *
 * Strict by default (every row decoded). A caller re-checking a bank it already
 * checked strictly, such as the app's launch, can pass `parseBankFile`, which
 * checks the shape and a sample of the answer keys instead of every row.
 */
export function adoptableBank(
  current: BankMeta,
  candidate: unknown,
  parse: (file: unknown) => Question[] = parseBankFileStrict,
): Question[] | null {
  const meta = bankMeta(candidate);
  if (!meta || meta.version === current.version) return null;
  if (Date.parse(meta.generatedAt) <= Date.parse(current.generatedAt)) return null;
  const rows = (candidate as BankFile).questions;
  const questions = parse(candidate);
  if (!Array.isArray(rows) || questions.length === 0 || questions.length !== rows.length) return null;
  if ((candidate as BankFile).count !== questions.length) return null;
  return questions;
}
