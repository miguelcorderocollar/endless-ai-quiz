import type { Question } from "@shared/lib/questions/schema";

import { createPersistedStore } from "./persistedStore";

/**
 * The native `bankCache`: the snapshots that keep repeat visits instant and a
 * cold offline launch from having nothing to show. The web reads its twin
 * synchronously from localStorage during render (`src/lib/web/bankCache.ts`);
 * here each is a persisted store the root layout hydrates once, which is why a
 * returning player sees their done list instead of a spinner.
 *
 * Three are cached: the published list (the done list), the category counts
 * (the picker) and the last signed-in identity (the masthead, and the outbox's
 * drain attribution). Null means "nothing cached yet", never a wrong zero.
 */
export type CategoryCount = { category: string; count: number };

export type CachedProfile = {
  displayName: string | null;
  handle: string | null;
  role: string;
  isAnonymous: boolean;
};

function nonEmptyArray<T>(value: unknown): T[] | null {
  return Array.isArray(value) && value.length > 0 ? (value as T[]) : null;
}

function sanitizeProfile(value: unknown): CachedProfile | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return {
    displayName: typeof raw.displayName === "string" ? raw.displayName : null,
    handle: typeof raw.handle === "string" ? raw.handle : null,
    role: typeof raw.role === "string" ? raw.role : "user",
    isAnonymous: raw.isAnonymous === true,
  };
}

// The first two keep their on-disk wrapper object, so an older save still loads.
export const listCacheStore = createPersistedStore<Question[] | null>({
  key: "endless-ai:bank-list:v1",
  empty: null,
  sanitize: (raw) => nonEmptyArray<Question>((raw as { questions?: unknown } | null)?.questions),
  serialize: (questions) => ({ questions }),
});

export const countsCacheStore = createPersistedStore<CategoryCount[] | null>({
  key: "endless-ai:counts:v1",
  empty: null,
  sanitize: (raw) => nonEmptyArray<CategoryCount>((raw as { counts?: unknown } | null)?.counts),
  serialize: (counts) => ({ counts }),
});

export const profileStore = createPersistedStore<CachedProfile | null>({
  key: "endless-ai:profile:v1",
  empty: null,
  sanitize: sanitizeProfile,
});

const stores = [listCacheStore, countsCacheStore, profileStore];

export const readListCache = listCacheStore.get;
export const readCountsCache = countsCacheStore.get;
export const readProfileCache = profileStore.get;
export const writeProfileCache = profileStore.set;
export const clearProfileCache = profileStore.clear;

export function writeListCache(questions: Question[]): void {
  if (questions.length > 0) listCacheStore.set(questions);
}

export function writeCountsCache(rows: CategoryCount[]): void {
  if (rows.length > 0) countsCacheStore.set(rows);
}

/** Subscribes to all three, for a screen that reads more than one. */
export function subscribeCaches(listener: () => void): () => void {
  const offs = stores.map((store) => store.subscribe(listener));
  return () => offs.forEach((off) => off());
}

/** One read of all three keys, awaited once by the root layout. */
export async function hydrateCaches(): Promise<void> {
  await Promise.all(stores.map((store) => store.hydrate()));
}

export function hasHydratedCaches(): boolean {
  return stores.every((store) => store.isHydrated());
}
