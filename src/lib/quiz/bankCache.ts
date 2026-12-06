import { CATEGORY_KEYS, questionSchema } from "../questions/schema";
import type { CategoryKey, Question } from "../questions/schema";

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

function safeRead<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function safeWrite(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* cache is a nicety, not a requirement */
  }
}

/**
 * The draw cache is gone: the web plays from the versioned local bank (#67,
 * architecture section 2), so there is no second copy of the questions to go
 * stale. This removes the snapshots an older build left behind, once per boot,
 * and nothing reads them, so a stale row can no longer reach the quiz.
 */
export function purgeLegacyDrawCaches(): void {
  if (typeof window === "undefined") return;
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, i) =>
      window.localStorage.key(i),
    );
    for (const key of keys) {
      if (key?.startsWith(DRAW_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    /* Storage may be unavailable. */
  }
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
  const cached = safeRead<{ questions?: unknown }>(LIST_KEY);
  return validQuestions(cached?.questions);
}

export function writeListCache(questions: Question[]): void {
  if (questions.length === 0) return;
  safeWrite(LIST_KEY, { questions, at: Date.now() });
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
  const cached = safeRead<{ counts?: unknown }>(COUNTS_KEY);
  return validCounts(cached?.counts);
}

export function writeCountsCache(counts: CategoryCount[]): void {
  if (counts.length === 0) return;
  safeWrite(COUNTS_KEY, { counts, at: Date.now() });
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
  const cached = safeRead<CachedProfile>(PROFILE_KEY);
  if (!cached || typeof cached !== "object") return null;
  return {
    displayName: typeof cached.displayName === "string" ? cached.displayName : null,
    handle: typeof cached.handle === "string" ? cached.handle : null,
    role: typeof cached.role === "string" ? cached.role : "user",
    isAnonymous: cached.isAnonymous === true,
  };
}

export function writeProfileCache(profile: CachedProfile): void {
  safeWrite(PROFILE_KEY, { ...profile, at: Date.now() });
}

export function clearProfileCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PROFILE_KEY);
  } catch {
    /* cache is a nicety */
  }
}

/** Clear the profile list and category counts, and any draw cache an older build left. */
export function clearQuizCaches(): void {
  if (typeof window === "undefined") return;
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, i) =>
      window.localStorage.key(i),
    );
    for (const key of keys) {
      if (key && (key.startsWith(DRAW_PREFIX) || key === LIST_KEY || key === COUNTS_KEY)) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    /* Storage may be unavailable. In-memory state is cleared separately. */
  }
}
