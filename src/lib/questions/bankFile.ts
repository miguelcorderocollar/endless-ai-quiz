import { z } from "zod";

import { type BankRow, decodedQuestion, decodeRow, revealAnswer } from "./bankCodec";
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
 * dropped and reported here, once, rather than in each app. The bank is
 * hundreds of questions; losing one broken row is invisible, which is why
 * skipping beats throwing.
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
 * The share of a bundle's schema-valid rows whose answer may fail to decode
 * before the whole file is refused (#194). A handful of bad rows is what a
 * hand-edit or a merge slip looks like, and losing them is invisible in a bank
 * of a thousand, so they are dropped one by one. A bank written under another
 * `answerKey` scheme (a changed hash or separator, served stale by the service
 * worker next to a newer decoder) fails on every row, so no row can be graded
 * and none should be played. 5% sits far from both: a few rows is under it
 * and a different scheme is at 100%, so no realistic case is near the line.
 */
export const MAX_UNDECODABLE_SHARE = 0.05;

/** What a read of a bundle found, for the loaders and the tests. */
export type BankReport = {
  questions: Question[];
  /** Rows dropped because the answer key matches none of the options. */
  undecodable: number;
  /** True when too many rows were undecodable and the file was refused whole. */
  rejected: boolean;
};

/**
 * The questions in a bundle that survive the schema, published only, and whose
 * answer decodes to exactly one option (#194). Anything that is not an array of
 * rows yields an empty bank, so a truncated or hand-mangled asset degrades to
 * "no offline play" instead of a crash. A file with more than
 * `MAX_UNDECODABLE_SHARE` undecodable rows also yields an empty bank.
 */
export function parseBankFile(file: unknown): Question[] {
  return readBankFile(file).questions;
}

/** `parseBankFile` with the counts, so a caller can say why a bank is empty. */
export function readBankFile(file: unknown): BankReport {
  const rows = (file as BankFile | null)?.questions;
  if (!Array.isArray(rows)) return { questions: [], undecodable: 0, rejected: false };
  const out: Question[] = [];
  let candidates = 0;
  let undecodable = 0;
  for (const row of rows) {
    const parsed = bankRowSchema.safeParse(row);
    if (!parsed.success || parsed.data.status !== "published") continue;
    candidates++;
    // The check `grade()` relies on: a row with no matching option would read
    // an empty answer and mark every pick wrong. The hash this costs is the
    // only one the row needs, since the answer is kept on the question.
    const answer = revealAnswer(parsed.data);
    if (answer === null) {
      undecodable++;
      continue;
    }
    out.push(decodedQuestion(parsed.data, answer));
  }
  if (undecodable > candidates * MAX_UNDECODABLE_SHARE) {
    return { questions: [], undecodable, rejected: true };
  }
  return { questions: out, undecodable, rejected: false };
}

/**
 * A stored row's shape, checked without decoding it: the load path's check.
 * The explanation is resolved lazily, so loading the bank costs a schema pass
 * and one hash per option (the answer check) but no text decoding.
 */
const bankRowSchema = questionSchema
  .omit({ answer: true, explanation: true, answerAliases: true })
  .extend({
    answerKey: z.string().regex(/^[0-9a-f]{64}$/),
    explanationEnc: z.string().min(1),
  });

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
 * `parseBankFile` once the encoding is undone.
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
 * checked strictly, such as the app's launch, can pass `parseBankFile` to skip
 * the decode cost.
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
