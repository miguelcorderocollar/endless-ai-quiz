export type RecentAnswer = {
  id: string;
  correct: boolean;
  at: number;
};

/** Cap: enough for the profile misses list, small enough for localStorage. */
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

/**
 * Guest progress. The web is guest-only (docs/architecture.md): progress lives in this
 * browser's localStorage and is never uploaded. Accounts and ranked state belong to the app.
 */
const KEY = "endless-ai:progress:v1";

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

export function readProgress(): SavedProgress {
  if (typeof window === "undefined") return EMPTY_PROGRESS;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY_PROGRESS;
    return sanitizeProgress(JSON.parse(raw));
  } catch {
    return EMPTY_PROGRESS;
  }
}

export function writeProgress(progress: SavedProgress): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    /* private browsing, quota, whatever. Progress is a nicety, not a requirement. */
  }
}

let cached: SavedProgress | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getProgressSnapshot(): SavedProgress {
  // Lazy-read localStorage on first client render (#31): the Elo masthead and
  // profile headline paint the known rating instantly instead of flashing
  // EMPTY (1000) until the hydrate effect runs. Cached reference keeps
  // useSyncExternalStore stable until updateProgress notifies.
  if (typeof window !== "undefined" && !cached) {
    cached = readProgress();
  }
  return cached ?? EMPTY_PROGRESS;
}

export function getProgressServerSnapshot(): SavedProgress {
  return EMPTY_PROGRESS;
}

/** Reads localStorage once on the client. The server snapshot stays empty, so hydration matches. */
export function hydrateProgress(): void {
  if (typeof window === "undefined" || cached) return;
  cached = readProgress();
  notify();
}

export function updateProgress(next: SavedProgress): void {
  cached = next;
  writeProgress(next);
  notify();
}
