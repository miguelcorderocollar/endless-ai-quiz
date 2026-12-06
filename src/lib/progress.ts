import {
  EMPTY_PROGRESS,
  sanitizeProgress,
  type SavedProgress,
} from "./quiz/progress";
import { readJson, writeJson } from "./web/storage";

/**
 * The web's progress store. The model (`SavedProgress`, `EMPTY_PROGRESS`,
 * `sanitizeProgress`) lives in the shared core, `src/lib/quiz/progress.ts`.
 *
 * Guest progress. The web is guest-only (docs/architecture.md): progress lives in this
 * browser's localStorage and is never uploaded. Accounts and ranked state belong to the app.
 */
const KEY = "endless-ai:progress:v1";

export function readProgress(): SavedProgress {
  return readJson(KEY, sanitizeProgress, EMPTY_PROGRESS);
}

function writeProgress(progress: SavedProgress): void {
  writeJson(KEY, progress);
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
