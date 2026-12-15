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
  /**
   * The answers the server has scored for the signed-in account (its
   * `userStats.serverAnswered`), kept so the optimistic Elo uses the same K
   * count as the server (#215). Absent for a guest and for progress saved
   * before this field existed; `scoringCount` then falls back to `answered`.
   */
  serverAnswered?: number;
  correct: number;
  /**
   * Answers in a row answered right, as the server counts its own (#68): a
   * right answer adds one, a miss resets it to zero. Tracked by `applyAnswer`,
   * so a guest has one too; a signed-in app still shows the server's.
   */
  streak: number;
  /**
   * Set on every save since #68, when `streak` started counting. A save
   * without it predates the rule and holds the old constant 1, so its streak
   * is rebuilt from `recent` once on read (`sanitizeProgress`).
   */
  streakTracked: true;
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
  streak: 0,
  streakTracked: true,
  lastPlayed: "",
  completed: [],
  recent: [],
};

/**
 * The count that selects K for the next answer: the server's own while signed
 * in (the app stores it at sign-in), the device's `answered` for a guest or an
 * old save. The one place the choice is made, so the optimistic update and the
 * server score the same answers with the same K.
 */
export function scoringCount(progress: Pick<SavedProgress, "answered" | "serverAnswered">): number {
  return progress.serverAnswered ?? progress.answered;
}

/**
 * The server's count for an account's rollup row, as `answers.answer` reads it:
 * `serverAnswered`, else 0 for a seeded account (it re-places from zero) and
 * `answered` for an older, unseeded row.
 */
export function serverCountOf(stats: {
  answered: number;
  serverAnswered?: number;
  seeded?: boolean;
}): number {
  return stats.serverAnswered ?? (stats.seeded ? 0 : stats.answered);
}

/**
 * Applies what a drain learned from the server: its rating and, when it sent
 * one, its answer count. Set together, so K and the rating never come from
 * different moments (#215). Only a signed-in device has a drain.
 */
export function reconcileFromDrain(
  progress: SavedProgress,
  drained: { lastRating: number; lastServerAnswered: number | null },
): SavedProgress {
  return {
    ...progress,
    rating: drained.lastRating,
    ...(drained.lastServerAnswered === null
      ? {}
      : { serverAnswered: drained.lastServerAnswered }),
  };
}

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

/** Right answers in a row at the end of the ring, newest last. */
function trailingRun(recent: readonly RecentAnswer[]): number {
  let run = 0;
  for (let i = recent.length - 1; i >= 0 && recent[i]!.correct; i--) run++;
  return run;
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

/** Spread into a progress: the field when it is a usable count, nothing otherwise. */
export function sanitizeServerAnswered(value: unknown): { serverAnswered?: number } {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? { serverAnswered: Math.floor(value) }
    : {};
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
  const recent = sanitizeRecent(value.recent);
  return {
    rating: finite(value.rating, EMPTY_PROGRESS.rating, 0, 10_000),
    answered: count(value.answered),
    ...sanitizeServerAnswered(value.serverAnswered),
    correct: count(value.correct),
    // A save from before #68 holds the old constant 1, which would read one
    // too high for good: its streak is the trailing run of right answers in
    // `recent` instead. Anything unusable is no streak at all.
    streak: value.streakTracked === true ? count(value.streak) : trailingRun(recent),
    streakTracked: true,
    lastPlayed: typeof value.lastPlayed === "string" ? value.lastPlayed : "",
    completed: sanitizeCompleted(value.completed),
    recent,
  };
}
