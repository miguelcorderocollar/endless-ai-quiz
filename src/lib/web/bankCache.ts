import { questionSchema } from "../questions/schema";
import type { Question } from "../questions/schema";
import { readJson, removeKeys, writeJson } from "./storage";

/**
 * Stale-while-revalidate snapshots for instant screen changes (#31).
 *
 * The full published list (profile done list) is persisted locally. Repeat visits paint the snapshot instantly and revalidate
 * in the background. Every value read back is validated (#67): storage is not
 * trusted, and a bad value reads as a miss. The quiz itself no longer caches
 * anything here; it plays from the versioned local bank.
 */

const DRAW_PREFIX = "endless-ai:draw-cache:v1:";
const LIST_KEY = "endless-ai:bank-list:v1";

/** `raw[name]` when `raw` is an object, else undefined. */
function field(raw: unknown, name: string): unknown {
  return typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[name] : undefined;
}

/**
 * The draw cache is gone: the web plays from the versioned local bank (#67,
 * architecture section 2), so there is no second copy of the questions to go
 * stale. This removes the snapshots an older build left behind, once per boot,
 * and nothing reads them, so a stale row can no longer reach the quiz.
 */
export function purgeLegacyDrawCaches(): void {
  removeKeys((key) => key.startsWith(DRAW_PREFIX));
}

/**
 * The rows of a cached list that are still valid questions. A cache written by
 * an older schema, truncated, or edited by hand must not reach a screen that
 * trusts its rows, so each row goes through the question schema and a bad one
 * is dropped. Null when nothing usable is left.
 */
export function validQuestions(value: unknown): Question[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.filter((row) => questionSchema.safeParse(row).success) as Question[];
  return rows.length > 0 ? rows : null;
}

export function readListCache(): Question[] | null {
  return readJson(LIST_KEY, (raw) => validQuestions(field(raw, "questions")), null);
}

export function writeListCache(questions: Question[]): void {
  if (questions.length === 0) return;
  writeJson(LIST_KEY, { questions, at: Date.now() });
}
