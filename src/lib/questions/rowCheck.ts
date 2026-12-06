import type { BankRow } from "./bankCodec";
import { CATEGORY_KEYS, type CategoryKey } from "./categories";
import type { Question, QuestionSource } from "./schema";

/**
 * The browser's check of a question row, written by hand so the browser never
 * loads zod (#71: the zod 4 runtime was most of the first-load chunk).
 *
 * `questionSchema` in `schema.ts` stays the authority for Node and Convex, where
 * the validator wants zod's issue messages. This module must accept and reject
 * exactly what it does, field by field, and return the same value (unknown keys
 * dropped, defaults filled). `src/lib/content/rowCheckParity.test.ts` holds the two together: the whole
 * content bank, plus every field pushed over each of its bounds, parsed by both,
 * and the results compared. Change a rule in `schema.ts` and that test fails
 * until this file follows.
 *
 * Every function returns the parsed value or null; a caller that needs to know
 * why uses `questionSchema`.
 */

const STATUSES = ["draft", "review", "published", "rejected"] as const;

const ID = /^[a-z]{3}-\d{4}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** What `BankRow.answerKey` holds: a SHA-256 in lowercase hex. */
const ANSWER_KEY = /^[0-9a-f]{64}$/;
/** The characters the URL parser deletes before it reads a string. */
const TAB_OR_NEWLINE = /[\t\n\r]/g;

type Obj = Record<string, unknown>;

function isObject(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const HIGH_SURROGATE = /[\uD800-\uDBFF]/;

/** Code points in `value`: a surrogate pair counts once, a lone surrogate as itself (zod 4 counts the same way). */
function codePoints(value: string): number {
  if (!HIGH_SURROGATE.test(value)) return value.length;
  let count = value.length;
  for (let i = 0; i < value.length - 1; i++) {
    if ((value.charCodeAt(i) & 0xfc00) === 0xd800 && (value.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      count--;
      i++;
    }
  }
  return count;
}

/** A string of `min` to `max` code points, as `z.string().min().max()` counts them. */
function text(value: unknown, min: number, max = Infinity): string | null {
  if (typeof value !== "string") return null;
  const n = codePoints(value);
  return n >= min && n <= max ? value : null;
}

/**
 * An array of strings (each `each` to `eachMax` long, non-empty by default), at
 * most `max` of them; `[]` for a missing value (zod's `.default([])`). Null when
 * it is anything else.
 */
function strings(value: unknown, max: number, each = 1, eachMax = Infinity): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  for (const item of value) if (text(item, each, eachMax) === null) return null;
  // A copy, as zod returns: the parsed row must not alias the file it came from.
  return (value as string[]).slice();
}

/** `z.url()`: whatever the platform's URL parser takes, minus the whitespace it ignores. */
function url(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return canParseUrl(trimmed) ? trimmed.replace(TAB_OR_NEWLINE, "") : null;
}

/** `URL.canParse` where the runtime has it (a phone's JS engine may not), else a try. */
function canParseUrl(value: string): boolean {
  try {
    if (typeof URL.canParse === "function") return URL.canParse(value);
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function source(value: unknown): QuestionSource | null {
  if (!isObject(value)) return null;
  switch (value.kind) {
    case "wikipedia": {
      const title = text(value.title, 1);
      const label = text(value.label, 1);
      return title !== null && label !== null ? { kind: "wikipedia", title, label } : null;
    }
    case "url": {
      const href = url(value.url);
      const label = text(value.label, 1);
      return href !== null && label !== null ? { kind: "url", url: href, label } : null;
    }
    case "none":
      return { kind: "none" };
    default:
      return null;
  }
}

function category(value: unknown): CategoryKey | null {
  return CATEGORY_KEYS.includes(value as CategoryKey) ? (value as CategoryKey) : null;
}

function status(value: unknown): Question["status"] | null {
  if (value === undefined) return "draft";
  return STATUSES.includes(value as Question["status"]) ? (value as Question["status"]) : null;
}

function matching(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

function options(value: unknown): string[] | null {
  return Array.isArray(value) && value.length === 4 ? strings(value, 4, 1, 120) : null;
}

function difficulty(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
}

/** The fields a stored bank row and a plain question share. */
type Shared = Omit<Question, "answer" | "explanation" | "answerAliases">;

function shared(raw: Obj): Shared | null {
  const id = matching(raw.id, ID);
  const questionText = text(raw.text, 10, 400);
  const choices = options(raw.options);
  const cat = category(raw.category);
  const tags = strings(raw.tags, 6);
  const level = difficulty(raw.difficulty);
  const src = source(raw.source);
  const state = status(raw.status);
  const addedAt = matching(raw.addedAt, DATE);
  if (
    id === null || questionText === null || choices === null || cat === null || tags === null ||
    level === null || src === null || state === null || addedAt === null
  ) {
    return null;
  }
  return {
    id,
    text: questionText,
    options: choices,
    category: cat,
    tags,
    difficulty: level,
    source: src,
    status: state,
    addedAt,
  };
}

/**
 * A plain question row, as `questionSchema.safeParse(raw)` would return it, or
 * null where that would fail. Covers `content/questions` rows, the app's Convex
 * rows and the web's list cache.
 */
export function parseQuestion(raw: unknown): Question | null {
  if (!isObject(raw)) return null;
  const base = shared(raw);
  const answer = text(raw.answer, 1);
  const explanation = text(raw.explanation, 20, 600);
  const answerAliases = strings(raw.answerAliases, 8);
  if (base === null || answer === null || explanation === null || answerAliases === null) return null;
  return {
    id: base.id,
    text: base.text,
    options: base.options,
    answer,
    category: base.category,
    tags: base.tags,
    difficulty: base.difficulty,
    explanation,
    source: base.source,
    answerAliases,
    status: base.status,
    addedAt: base.addedAt,
  };
}

/**
 * A stored `bank.json` row's shape, checked without decoding it: the same
 * checks as `parseQuestion` on the fields that stay plain, and the encoded
 * `answerKey` and `explanationEnc` in place of `answer` and `explanation`.
 */
export function parseBankRow(raw: unknown): BankRow | null {
  if (!isObject(raw)) return null;
  const base = shared(raw);
  const answerKey = matching(raw.answerKey, ANSWER_KEY);
  const explanationEnc = text(raw.explanationEnc, 1);
  if (base === null || answerKey === null || explanationEnc === null) return null;
  return { ...base, answerKey, explanationEnc };
}
