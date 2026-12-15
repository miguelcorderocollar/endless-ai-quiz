import {
  EMPTY_PROGRESS,
  sanitizeProgress,
  type SavedProgress,
} from "@shared/lib/quiz/progress";
import { sanitizeFilter } from "@shared/lib/quiz/filter";
import type { CategoryKey } from "@shared/lib/questions/categories";

import { createPersistedStore } from "./persistedStore";

/**
 * Progress and the fun-mode filter for the native app. The model and both
 * sanitizers are the shared core's (`src/lib/quiz`), the ones the web reads
 * through, so a bad value on disk is repaired the same way on both. Only the
 * storage differs: AsyncStorage behind `createPersistedStore`. Signed-in answers
 * travel through `lib/outbox.ts`; this holds the optimistic local numbers.
 */
export { EMPTY_PROGRESS };

export const progressStore = createPersistedStore<SavedProgress>({
  key: "endless-ai:progress:v1",
  empty: EMPTY_PROGRESS,
  sanitize: sanitizeProgress,
});

const NO_CATEGORIES: CategoryKey[] = [];

export const filterStore = createPersistedStore<CategoryKey[]>({
  key: "endless-ai:filter:v1",
  empty: NO_CATEGORIES,
  sanitize: sanitizeFilter,
});

export const getProgress = progressStore.get;
export const updateProgress = progressStore.set;

/** Loads both keys once on launch (and on mount of a screen: a repeat is a no-op). */
export async function hydrateProgress(): Promise<void> {
  await Promise.all([progressStore.hydrate(), filterStore.hydrate()]);
}
