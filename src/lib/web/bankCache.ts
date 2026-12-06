import { CATEGORY_KEYS, questionSchema } from "../questions/schema";
import type { CategoryKey, Question } from "../questions/schema";
import { readJson, removeItem, removeKeys, writeJson } from "./storage";

/**
 * Stale-while-revalidate snapshots for instant screen changes (#31).
 *
 * The full published list (profile done list) and the category counts are
 * persisted locally. Repeat visits paint the snapshot instantly and revalidate
 * in the background. Every value read back is validated (#67): storage is not
 * trusted, and a bad value reads as a miss. The quiz itself no longer caches
 * anything here; it plays from the versioned local bank.
 */

const DRAW_PREFIX = "endless-ai:draw-cache:v1:";
const LIST_KEY = "endless-ai:bank-list:v1";
const COUNTS_KEY = "endless-ai:counts:v1";
const PROFILE_KEY = "endless-ai:profile:v1";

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

export type CategoryCount = { category: string; count: number };

/** The category counts that name a real category with a usable count. */
export function validCounts(value: unknown): CategoryCount[] | null {
  if (!Array.isArray(value)) return null;
  const rows = value.filter(
    (row): row is CategoryCount =>
      typeof row === "object" &&
      row !== null &&
      CATEGORY_KEYS.includes((row as CategoryCount).category as CategoryKey) &&
      Number.isInteger((row as CategoryCount).count) &&
      (row as CategoryCount).count >= 0,
  );
  return rows.length > 0 ? rows : null;
}

export function readCountsCache(): CategoryCount[] | null {
  return readJson(COUNTS_KEY, (raw) => validCounts(field(raw, "counts")), null);
}

export function writeCountsCache(counts: CategoryCount[]): void {
  if (counts.length === 0) return;
  writeJson(COUNTS_KEY, { counts, at: Date.now() });
}

export type CachedProfile = {
  displayName: string | null;
  handle: string | null;
  role: string;
  isAnonymous: boolean;
};

/**
 * Last signed-in header. The profile name is known data: paint it instantly
 * while `users.me` revalidates instead of flashing a skeleton. Cleared on
 * sign-out so a guest never sees the previous account's name.
 */
export function readProfileCache(): CachedProfile | null {
  return readJson(PROFILE_KEY, sanitizeProfile, null);
}

function sanitizeProfile(raw: unknown): CachedProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const cached = raw as Partial<Record<keyof CachedProfile, unknown>>;
  return {
    displayName: typeof cached.displayName === "string" ? cached.displayName : null,
    handle: typeof cached.handle === "string" ? cached.handle : null,
    role: typeof cached.role === "string" ? cached.role : "user",
    isAnonymous: cached.isAnonymous === true,
  };
}

export function writeProfileCache(profile: CachedProfile): void {
  writeJson(PROFILE_KEY, { ...profile, at: Date.now() });
}

export function clearProfileCache(): void {
  removeItem(PROFILE_KEY);
}

/** Clear the profile list and category counts, and any draw cache an older build left. */
export function clearQuizCaches(): void {
  // In-memory state is cleared separately.
  removeKeys((key) => key.startsWith(DRAW_PREFIX) || key === LIST_KEY || key === COUNTS_KEY);
}
