import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  EMPTY_PROGRESS as SHARED_EMPTY_PROGRESS,
  RECENT_CAP,
  sanitizeServerAnswered,
  type SavedProgress,
} from "@shared/lib/quiz/progress";

/**
 * Progress storage for the native app. The web app keeps this in localStorage
 * (`src/lib/progress.ts`); there is no `window` here and no synchronous storage
 * to guard against, so the shape is mirrored onto AsyncStorage and only the
 * persistence differs.
 *
 * The model is imported from the shared core (`src/lib/quiz/progress.ts`)
 * rather than restated. That is the point of the shared lib: a field added on
 * one side is a type error on the other, which is how the two stores stop
 * drifting. The core is pure, so importing it runs no storage code.
 *
 * Signed-in answers travel through `lib/outbox.ts`, the AsyncStorage adapter
 * over the shared `outboxCore` — the exact-replay semantics the server depends
 * on, with this store holding only the optimistic local numbers.
 */
const PROGRESS_KEY = "endless-ai:progress:v1";
const FILTER_KEY = "endless-ai:filter:v1";

/**
 * The shared empty record, re-exported — not restated. A default changed in one
 * place (the 1000 starting rating, the streak seed) is exactly how two apps
 * start disagreeing about a fresh player, so there is one object.
 */
export const EMPTY_PROGRESS: SavedProgress = SHARED_EMPTY_PROGRESS;

function sanitizeRecent(value: unknown): SavedProgress["recent"] {
  if (!Array.isArray(value)) return [];
  const out: SavedProgress["recent"] = [];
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

export function parseProgress(raw: string | null): SavedProgress {
  if (!raw) return EMPTY_PROGRESS;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedProgress>;
    const { serverAnswered: _raw, ...rest } = parsed; // re-added below, sanitized
    return {
      ...EMPTY_PROGRESS,
      ...rest,
      ...sanitizeServerAnswered(parsed.serverAnswered),
      recent: sanitizeRecent(parsed.recent),
    };
  } catch {
    return EMPTY_PROGRESS;
  }
}

export async function readProgress(): Promise<SavedProgress> {
  try {
    return parseProgress(await AsyncStorage.getItem(PROGRESS_KEY));
  } catch {
    return EMPTY_PROGRESS;
  }
}

export async function readFilter(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(FILTER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((c) => typeof c === "string") : [];
  } catch {
    return [];
  }
}

export async function writeFilter(categories: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(FILTER_KEY, JSON.stringify(categories));
  } catch {
    /* filter is a nicety, not a requirement */
  }
}

/**
 * Subscribable store, mirroring the web's `useSyncExternalStore` cache so the
 * Elo masthead and the profile headline read the same value the quiz writes.
 * `getSnapshot` is a cache slot, not the value itself, so a rebuild that
 * returns a fresh object every call would spin `useSyncExternalStore` forever.
 */
let cached: SavedProgress | null = null;
let filterCached: string[] | null = null;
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

export function getProgress(): SavedProgress {
  // Pure: no assignment. The mirrors are written by `hydrateProgress`,
  // `updateProgress` and `updateFilter` only. Assigning here would mutate module
  // state during render, which is a render loop the day a writer notifies.
  return cached ?? EMPTY_PROGRESS;
}

export function getFilter(): string[] {
  return filterCached ?? [];
}

export function hasHydrated(): boolean {
  return cached !== null || filterCached !== null;
}

/** Loads both keys once on mount. Same job as the web's `hydrateProgress`. */
export async function hydrateProgress(): Promise<void> {
  // Never overwrite a mirror that already has a value. The layout hydrates on
  // launch and screens re-hydrate on mount; a slow disk resolving after the
  // player has already answered would otherwise clobber optimistic in-memory
  // progress with a stale snapshot. The web guards the same way.
  const [progress, filter] = await Promise.all([readProgress(), readFilter()]);
  if (cached === null) cached = progress;
  if (filterCached === null) filterCached = filter;
  notify();
}

/**
 * Optimistic write, like the web: the rating moves the instant you answer and
 * the store is not re-read. The await is fire-and-forget because a failed
 * write costs you history, not the answer you just gave.
 */
export function updateProgress(next: SavedProgress): void {
  cached = next;
  notify();
  void AsyncStorage.setItem(PROGRESS_KEY, JSON.stringify(next)).catch(() => {});
}

export function updateFilter(categories: string[]): void {
  filterCached = categories;
  notify();
  void writeFilter(categories);
}
