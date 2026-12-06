import { hasKey, readItem, readJson, removeKeys, writeItem } from "./storage";

/**
 * The web is guest-only (#116, docs/architecture.md section 3). Players who
 * signed in on the web before that still have their account in Convex; it is
 * reached from the app now.
 *
 * On the first load after the upgrade, `retireLegacyAccount` records a one-time
 * marker (so the profile can keep saying "your account lives in the app now"),
 * then removes what the web can no longer use: the Convex auth tokens, the
 * cached signed-in profile, the answer outbox (nothing can send it now) and the
 * retired category-count cache. Local progress is never touched. Every read and
 * write goes through `./storage`, like the rest of the web's local state.
 */
export const LEGACY_MARKER_KEY = "endless-ai:legacy-account:v1";
const PROFILE_KEY = "endless-ai:profile:v1";
const OUTBOX_KEY = "endless-ai:answer-outbox:v1";
const COUNTS_KEY = "endless-ai:counts:v1";
const TOKEN_PREFIXES = ["__convexAuthJWT", "__convexAuthRefreshToken"];

function isToken(key: string): boolean {
  return TOKEN_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** A cached profile of a named (non-anonymous) account; anything else is not one. */
function isSignedInProfile(raw: unknown): boolean {
  if (typeof raw !== "object" || raw === null) return false;
  const profile = raw as { isAnonymous?: unknown; handle?: unknown };
  return profile.isAnonymous !== true && typeof profile.handle === "string";
}

/** Whether this browser held a web account: the marker, or leftovers not yet retired. */
export function hadWebAccount(): boolean {
  return (
    readItem(LEGACY_MARKER_KEY) === "1" ||
    hasKey(isToken) ||
    readJson(PROFILE_KEY, isSignedInProfile, false)
  );
}

/** Idempotent. Returns whether this browser held a web account. */
export function retireLegacyAccount(): boolean {
  const had = hadWebAccount();
  if (had) writeItem(LEGACY_MARKER_KEY, "1");
  removeKeys((key) => isToken(key) || key === PROFILE_KEY || key === OUTBOX_KEY || key === COUNTS_KEY);
  return had;
}
