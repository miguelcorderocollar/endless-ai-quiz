/**
 * The progress model (#175): the shape of a player's saved progress, its empty
 * value and the one sanitizer for whatever comes back from storage. Pure, like
 * the rest of the core, so the web store (`src/lib/progress.ts`), the native
 * store and `applyAnswer` all share it. Where the value is kept is each app's
 * business.
 */
export type RecentAnswer = {
  id: string;
  correct: boolean;
  at: number;
};

/** Cap: enough for the profile misses list, small enough for device storage. */
export const RECENT_CAP = 100;

export type SavedProgress = {
  rating: number;
  answered: number;
  correct: number;
  streak: number;
  lastPlayed: string;
  /** Question ids answered correctly. Failed ones reappear, so this is the done list. */
  completed: string[];
  /** Newest-last ring buffer of recent attempts (both verdicts). Drives the profile misses list. */
  recent: RecentAnswer[];
};

export const EMPTY_PROGRESS: SavedProgress = {
  rating: 1000,
  answered: 0,
  correct: 0,
  streak: 1,
  lastPlayed: "",
  completed: [],
  recent: [],
};

function sanitizeRecent(value: unknown): RecentAnswer[] {
  if (!Array.isArray(value)) return [];
  const out: RecentAnswer[] = [];
  for (const entry of value) {
    if (
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { id?: unknown }).id === "string" &&
      typeof (entry as { correct?: unknown }).correct === "boolean"
    ) {
      out.push({
        id: (entry as { id: string }).id,
        correct: (entry as { correct: boolean }).correct,
        at:
          typeof (entry as { at?: unknown }).at === "number"
            ? (entry as { at: number }).at
            : 0,
      });
    }
  }
  return out.slice(-RECENT_CAP);
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function count(value: unknown): number {
  return Math.floor(finite(value, 0, 0, Number.MAX_SAFE_INTEGER));
}

function sanitizeCompleted(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter((id): id is string => typeof id === "string" && id !== "");
  return [...new Set(ids)];
}

/**
 * Turns whatever came out of storage into a `SavedProgress`: every field is
 * checked and a bad one falls back to its empty value, so a value written by an
 * older build, edited by hand or cut off mid-write can neither crash the quiz
 * nor poison the draw (a non-array `completed` used to throw in `applyAnswer`,
 * a string rating turned the Elo into NaN). A value that is not an object at
 * all is the empty progress. The done list is deduplicated, which keeps the
 * draw's exclusion set honest.
 */
export function sanitizeProgress(raw: unknown): SavedProgress {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return EMPTY_PROGRESS;
  const value = raw as Record<string, unknown>;
  return {
    rating: finite(value.rating, EMPTY_PROGRESS.rating, 0, 10_000),
    answered: count(value.answered),
    correct: count(value.correct),
    streak: count(value.streak) || EMPTY_PROGRESS.streak,
    lastPlayed: typeof value.lastPlayed === "string" ? value.lastPlayed : "",
    completed: sanitizeCompleted(value.completed),
    recent: sanitizeRecent(value.recent),
  };
}
