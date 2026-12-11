/**
 * Verifies a Google ID token on the server (#112, `docs/auth-google.md`).
 *
 * The app gets the token from Google natively (Credential Manager on Android,
 * the Google Sign-In SDK on iOS) and hands it to Convex Auth's `signIn`. Convex
 * Auth 0.0.x has no provider that accepts a native ID token, so a
 * `ConvexCredentials` provider (`convex/auth.ts`) calls this and signs in the
 * Google account it names. Nothing here trusts the client: every claim the
 * sign-in relies on is checked against Google's published keys.
 *
 * The checks are Google's own list
 * (https://developers.google.com/identity/gsi/web/guides/verify-google-id-token):
 * an RS256 signature by a key in Google's JWKS, `iss` is Google, `aud` is one
 * of our client ids, and `exp` has not passed. On top of that the email must
 * be verified. Accounts are keyed by `sub`, never by email; the email only
 * grants admin when Google is authoritative for it (`isAuthoritativeGoogleEmail`).
 *
 * Not checked, deliberately: `azp` (on Android it is the Android client id;
 * `aud` is the check Google asks for) and `nbf` (Google ID tokens carry `iat`,
 * which is checked). No nonce is issued by the server yet, so a stolen token
 * replays until `exp`; see `docs/auth-google.md` → Risks.
 *
 * WebCrypto only, no `jose`: Convex's default runtime has `crypto.subtle`, and
 * the root package does not depend on `jose` directly (it arrives only through
 * `@convex-dev/auth`). Pure apart from the injected key lookup, so the unit
 * test signs tokens with a throwaway key and never calls Google.
 */

export const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
export const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

/** Tolerated clock difference between Google and the Convex host, in seconds. */
export const CLOCK_SKEW_SECONDS = 60;

export type GoogleIdentity = {
  /** Google's stable account id. The account key, never the email. */
  sub: string;
  email: string;
  /** The client id the token was issued to (one of `audiences`). */
  aud: string;
  /** Google Workspace domain (`hd` claim), or null for a consumer account. */
  hd: string | null;
  /**
   * Whether Google is the authority for this address, so its
   * `email_verified` can be trusted for identity decisions (admin, linking).
   * See `isAuthoritativeGoogleEmail`.
   */
  emailAuthoritative: boolean;
};

/**
 * Google vouches for `email_verified` only where it owns the mailbox: an
 * `@gmail.com` address, or a Workspace account (the `hd` claim) whose address
 * is in that domain. A consumer Google account can be registered on any
 * address, say `boss@example.com`, and Google's "verified" then means only
 * that someone once clicked a link sent there, not that they still control it.
 * So an unauthoritative email is stored for contact only and never grants a
 * role or joins an account.
 */
export function isAuthoritativeGoogleEmail(email: string, hd: string | null): boolean {
  const address = email.toLowerCase();
  if (address.endsWith("@gmail.com")) return true;
  return hd !== null && hd.length > 0 && address.endsWith(`@${hd.toLowerCase()}`);
}

export type GoogleIdTokenFailure =
  | "malformed"
  | "algorithm"
  | "unknown-key"
  | "signature"
  | "issuer"
  | "audience"
  | "expired"
  | "not-yet-valid"
  | "email"
  | "nonce";

export class GoogleIdTokenError extends Error {
  constructor(readonly reason: GoogleIdTokenFailure) {
    super(`Google ID token rejected: ${reason}`);
    this.name = "GoogleIdTokenError";
  }
}

/** Looks up a signing key by `kid`; null when Google has no such key. */
export type KeyLookup = (kid: string) => Promise<JsonWebKey | null>;

export type VerifyOptions = {
  /** Accepted `aud` values: our OAuth client ids. Empty rejects everything. */
  audiences: readonly string[];
  keys: KeyLookup;
  /** Current time in milliseconds. */
  now: number;
  /** When set, the token's `nonce` claim must equal it. */
  nonce?: string;
};

type Header = { alg?: unknown; kid?: unknown };
type Claims = {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  email?: unknown;
  email_verified?: unknown;
  hd?: unknown;
  nonce?: unknown;
};

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) throw new GoogleIdTokenError("malformed");
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson<T>(part: string): T {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlBytes(part)));
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new GoogleIdTokenError("malformed");
    }
    return value as T;
  } catch {
    throw new GoogleIdTokenError("malformed");
  }
}

export async function verifyGoogleIdToken(
  token: unknown,
  options: VerifyOptions,
): Promise<GoogleIdentity> {
  if (typeof token !== "string" || token.length > 8192) {
    throw new GoogleIdTokenError("malformed");
  }
  const parts = token.split(".");
  if (parts.length !== 3) throw new GoogleIdTokenError("malformed");
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = decodeJson<Header>(headerPart);
  const claims = decodeJson<Claims>(payloadPart);

  // Pin the algorithm before touching a key: "none" and HS256 are the
  // classic ways to make a verifier accept a token it did not check.
  if (header.alg !== "RS256") throw new GoogleIdTokenError("algorithm");
  if (typeof header.kid !== "string" || header.kid.length === 0) {
    throw new GoogleIdTokenError("unknown-key");
  }

  const jwk = await options.keys(header.kid);
  if (jwk === null || jwk.kty !== "RSA") throw new GoogleIdTokenError("unknown-key");

  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      base64UrlBytes(signaturePart),
      new TextEncoder().encode(`${headerPart}.${payloadPart}`),
    );
  } catch {
    valid = false;
  }
  if (!valid) throw new GoogleIdTokenError("signature");

  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.includes(claims.iss)) {
    throw new GoogleIdTokenError("issuer");
  }
  // Google issues `aud` as a single client id. An array, or a client id that
  // is not ours (a token minted for another app), is refused.
  if (typeof claims.aud !== "string" || !options.audiences.includes(claims.aud)) {
    throw new GoogleIdTokenError("audience");
  }

  const nowSeconds = Math.floor(options.now / 1000);
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_SECONDS <= nowSeconds) {
    throw new GoogleIdTokenError("expired");
  }
  if (typeof claims.iat === "number" && claims.iat - CLOCK_SKEW_SECONDS > nowSeconds) {
    throw new GoogleIdTokenError("not-yet-valid");
  }

  if (typeof claims.sub !== "string" || claims.sub.length === 0) {
    throw new GoogleIdTokenError("malformed");
  }
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (typeof claims.email !== "string" || !verified) {
    throw new GoogleIdTokenError("email");
  }

  if (options.nonce !== undefined && claims.nonce !== options.nonce) {
    throw new GoogleIdTokenError("nonce");
  }

  const email = claims.email.toLowerCase();
  const hd = typeof claims.hd === "string" && claims.hd.length > 0 ? claims.hd.toLowerCase() : null;
  return {
    sub: claims.sub,
    email,
    aud: claims.aud,
    hd,
    emailAuthoritative: isAuthoritativeGoogleEmail(email, hd),
  };
}

/** Parses the comma-separated client id list from the backend env. */
export function parseAudiences(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

type CachedKeys = { keys: JsonWebKey[]; expiresAt: number };

/**
 * Google's signing keys, cached per Convex isolate for the `max-age` Google
 * sends (hours, typically). A `kid` not in the cache forces one refetch, which
 * is how a key rotation is picked up before the cache would expire.
 */
export function googleKeyLookup(
  fetchJwks: () => Promise<Response> = () => fetch(GOOGLE_JWKS_URL),
  clock: () => number = Date.now,
): KeyLookup {
  let cached: CachedKeys | null = null;

  async function load(): Promise<CachedKeys> {
    const response = await fetchJwks();
    if (!response.ok) throw new Error(`Google JWKS fetch failed: ${response.status}`);
    const body = (await response.json()) as { keys?: unknown };
    const keys = Array.isArray(body.keys) ? (body.keys as JsonWebKey[]) : [];
    const maxAge = /max-age=(\d+)/.exec(response.headers.get("cache-control") ?? "");
    const ttl = maxAge ? Number(maxAge[1]) * 1000 : 60 * 60 * 1000;
    cached = { keys, expiresAt: clock() + ttl };
    return cached;
  }

  const find = (set: CachedKeys, kid: string) =>
    set.keys.find((k) => (k as { kid?: string }).kid === kid) ?? null;

  let lastFetch = -Infinity;

  return async (kid) => {
    const current = cached;
    if (current !== null && current.expiresAt > clock()) {
      const hit = find(current, kid);
      if (hit) return hit;
      // An unknown kid on a fresh cache refetches at most once a minute, so a
      // stream of made-up kids cannot turn sign-in into a Google fetch loop.
      if (clock() - lastFetch < 60_000) return null;
    }
    lastFetch = clock();
    return find(await load(), kid);
  };
}
