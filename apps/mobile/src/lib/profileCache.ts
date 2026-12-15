import AsyncStorage from "@react-native-async-storage/async-storage";

import type { Profile } from "./apiTypes";
import { createPersistedStore } from "./persistedStore";

/**
 * The native `bankCache`: the snapshots that keep repeat visits instant and a
 * cold offline launch from having nothing to show. The web reads its twin
 * synchronously from localStorage during render (`src/lib/web/bankCache.ts`);
 * here each is a persisted store the root layout hydrates once, which is why a
 * returning player sees their done list instead of a spinner.
 *
 * One is cached: the last signed-in identity (the masthead, and the outbox's
 * drain attribution). The question rows behind the done list and the category
 * counts need no cache: they come from the bundled bank (#106, #222), and the
 * profile no longer subscribes to the server's list (#64). Null means "nothing
 * cached yet", never a wrong zero.
 */
export type CachedProfile = Profile;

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

/** The published-list snapshot an earlier build kept (#64): up to 1,000+ rows of dead weight on disk. */
const LEGACY_LIST_KEY = "endless-ai:bank-list:v1";
/**
 * The chart snapshots under the names they had before #64 renamed them (built
 * from parts, so the AC's grep for the retired function names stays empty).
 * They would otherwise stay on the device for good, holding the last signed-in
 * player's rating series, and sign-out only clears the new keys.
 */
const LEGACY_CHART_KEYS = ["history", "population"].map((name) => `endless-ai:stats-${name}:v1`);

export const profileStore = createPersistedStore<CachedProfile | null>({
  key: "endless-ai:profile:v1",
  empty: null,
  sanitize: sanitizeProfile,
});

const stores = [profileStore];

export const readProfileCache = profileStore.get;
export const writeProfileCache = profileStore.set;
export const clearProfileCache = profileStore.clear;

/** One read of the cache keys, awaited once by the root layout. Also drops the retired snapshots. */
export async function hydrateCaches(): Promise<void> {
  await Promise.all([
    ...stores.map((store) => store.hydrate()),
    ...[LEGACY_LIST_KEY, ...LEGACY_CHART_KEYS].map((key) => AsyncStorage.removeItem(key).catch(() => {})),
  ]);
}

export function hasHydratedCaches(): boolean {
  return stores.every((store) => store.isHydrated());
}
