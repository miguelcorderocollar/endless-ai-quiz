/**
 * The web is guest-only (#116, docs/architecture.md section 3). Players who
 * signed in on the web before that still have their account in Convex; it is
 * reached from the app now. This tells the profile whether to say so.
 *
 * Read-only on purpose: the old auth tokens and the cached profile are left in
 * place, so nothing a player had is deleted by the upgrade.
 */
const PROFILE_KEY = "endless-ai:profile:v1";
const TOKEN_PREFIXES = ["__convexAuthJWT", "__convexAuthRefreshToken"];

type KeyStore = Pick<Storage, "length" | "key" | "getItem">;

export function hadWebAccount(store: KeyStore | null): boolean {
  if (!store) return false;
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && TOKEN_PREFIXES.some((prefix) => key.startsWith(prefix))) return true;
    }
    const raw = store.getItem(PROFILE_KEY);
    if (!raw) return false;
    const profile: unknown = JSON.parse(raw);
    return (
      typeof profile === "object" &&
      profile !== null &&
      (profile as { isAnonymous?: unknown }).isAnonymous !== true &&
      typeof (profile as { handle?: unknown }).handle === "string"
    );
  } catch {
    return false;
  }
}

export function browserHadWebAccount(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return hadWebAccount(window.localStorage);
  } catch {
    return false;
  }
}
