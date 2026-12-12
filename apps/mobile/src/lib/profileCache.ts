import type { Question } from "@shared/lib/questions/schema";

import type { Profile } from "./apiTypes";
import { createPersistedStore } from "./persistedStore";

/**
 * The native `bankCache`: the snapshots that keep repeat visits instant and a
 * cold offline launch from having nothing to show. The web reads its twin
 * synchronously from localStorage during render (`src/lib/web/bankCache.ts`);
 * here each is a persisted store the root layout hydrates once, which is why a
 * returning player sees their done list instead of a spinner.
 *
 * Two are cached: the published list (the done list) and the last signed-in
 * identity (the masthead, and the outbox's drain attribution). Category counts
 * need no cache: they come from the bundled bank (#222). Null means "nothing cached yet", never a wrong zero.
 */
export type CachedProfile = Profile;

function nonEmptyArray<T>(value: unknown): T[] | null {
  return Array.isArray(value) && value.length > 0 ? (value as T[]) : null;
}

/**
 * Every role the server can return, derived from the generated api type: a role
 * added in `convex/schema.ts` makes this literal a type error until it is listed
 * (#232), instead of the cache quietly turning it into "user".
 */
const ROLES = { user: true, admin: true } satisfies Record<CachedProfile["role"], true>;

function isRole(value: unknown): value is CachedProfile["role"] {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ROLES, value);
}

export function sanitizeProfile(value: unknown): CachedProfile | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return {
    displayName: typeof raw.displayName === "string" ? raw.displayName : null,
    handle: typeof raw.handle === "string" ? raw.handle : null,
    role: isRole(raw.role) ? raw.role : "user",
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

export const profileStore = createPersistedStore<CachedProfile | null>({
  key: "endless-ai:profile:v1",
  empty: null,
  sanitize: sanitizeProfile,
});

const stores = [listCacheStore, profileStore];

export const readListCache = listCacheStore.get;
export const readProfileCache = profileStore.get;
export const writeProfileCache = profileStore.set;
export const clearProfileCache = profileStore.clear;

export function writeListCache(questions: Question[]): void {
  if (questions.length > 0) listCacheStore.set(questions);
}

/** One read of all three keys, awaited once by the root layout. */
export async function hydrateCaches(): Promise<void> {
  await Promise.all(stores.map((store) => store.hydrate()));
}

export function hasHydratedCaches(): boolean {
  return stores.every((store) => store.isHydrated());
}
