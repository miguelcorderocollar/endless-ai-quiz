import type { Question } from "./schema";
import { sha256Hex, utf8Bytes, utf8Text } from "./sha256";

/**
 * How a question is written into `bank.json` (#105), and read back.
 *
 * The bank sits on every device for offline play, so its answers cannot be
 * secret (docs/architecture.md, section 8). This is friction, not security: a
 * glance at the file, the network tab or `grep` should not show which option is
 * right, and the explanation (which usually names the answer) should not be
 * readable either.
 *
 * - `answer` is replaced by `answerKey = sha256(id + answer)`. The id salts it,
 *   so two questions sharing an answer get different keys. The right option is
 *   recovered by hashing each of the four options, which is the point: anyone
 *   holding the bank can do it, nobody reads it at a glance.
 * - `explanation` becomes `explanationEnc`, base64 of its UTF-8 bytes.
 *
 * Pure and dependency-free, so the generator, the web, the Expo app and the
 * core all share it.
 */

/** A question as stored in `bank.json`: no plain `answer`, no plain `explanation`. */
export type BankRow = Omit<Question, "answer" | "explanation" | "answerAliases"> & {
  answerKey: string;
  explanationEnc: string;
};

/** The fields needed to grade without knowing the answer in plain text. */
export type Keyed = { id: string; options: readonly string[]; answerKey: string };

export function answerKeyFor(id: string, answer: string): string {
  return sha256Hex(id + "\u0000" + answer);
}

/** The option whose key matches, or null when none does (a corrupt row). */
export function revealAnswer(question: Keyed): string | null {
  return question.options.find((o) => answerKeyFor(question.id, o) === question.answerKey) ?? null;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeText(text: string): string {
  const bytes = utf8Bytes(text);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]!;
    out += b === undefined ? "=" : ALPHABET[(n >> 6) & 63]!;
    out += c === undefined ? "=" : ALPHABET[n & 63]!;
  }
  return out;
}

/** Inverse of `encodeText`. Null on anything that is not valid base64 UTF-8. */
export function decodeText(encoded: string): string | null {
  const clean = encoded.replace(/=+$/, "");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  try {
    return utf8Text(bytes);
  } catch {
    return null;
  }
}

/**
 * `answerAliases` is dropped: the aliases often spell out the answer, and no
 * client reads them (grading is by option text; aliases are an authoring aid).
 */
export function encodeQuestion(question: Question): BankRow {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { answer, explanation, answerAliases, ...rest } = question;
  return {
    ...rest,
    answerKey: answerKeyFor(question.id, answer),
    explanationEnc: encodeText(explanation),
  };
}

/**
 * A stored row back to a `Question`, or null when it cannot be (missing key,
 * no option matches, bad encoding). Callers still run the schema over the
 * result; this only undoes the encoding.
 */
export function decodeRow(row: unknown): unknown {
  if (!row || typeof row !== "object") return null;
  const { answerKey, explanationEnc, ...rest } = row as Record<string, unknown>;
  if (typeof answerKey !== "string" || typeof explanationEnc !== "string") return null;
  if (typeof rest.id !== "string" || !Array.isArray(rest.options)) return null;
  const options = rest.options.filter((o): o is string => typeof o === "string");
  const answer = revealAnswer({ id: rest.id, options, answerKey });
  const explanation = decodeText(explanationEnc);
  if (answer === null || explanation === null) return null;
  return { ...rest, answer, explanation };
}

/**
 * A `Question` over a stored row whose `answer` and `explanation` are resolved
 * on first read and then kept (#105). Decoding the whole bank up front costs
 * one hash per option and one base64 decode per row, which is a visible pause
 * on a phone without a JIT; a run only ever reads a handful of explanations.
 * Spreading or serialising the object reads the getters, so it still looks like
 * a plain question to every caller.
 *
 * A row whose key matches no option reads `answer` as "" and grades every pick
 * wrong. `parseBankFile` never lets one through (#194); this builder does not
 * check, so call it only on a row that has been.
 */
export function lazyQuestion(row: BankRow): Question {
  return buildQuestion(row, () => revealAnswer(row) ?? "");
}

/**
 * Same as `lazyQuestion` for a row whose answer is already known, so the check
 * that proved it decodes (`parseBankFile`) is the only hashing the row costs.
 */
export function decodedQuestion(row: BankRow, answer: string): Question {
  return buildQuestion(row, () => answer);
}

function buildQuestion(row: BankRow, answer: () => string): Question {
  const question = { ...row, answerAliases: [] } as Record<string, unknown>;
  delete question.answerKey;
  delete question.explanationEnc;
  const memo = (key: "answer" | "explanation", compute: () => string) => {
    Object.defineProperty(question, key, {
      enumerable: true,
      configurable: true,
      get() {
        const value = compute();
        Object.defineProperty(question, key, { value, enumerable: true, writable: true, configurable: true });
        return value;
      },
    });
  };
  memo("answer", answer);
  memo("explanation", () => decodeText(row.explanationEnc) ?? "");
  return question as unknown as Question;
}
