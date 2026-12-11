/**
 * Native Google sign-in, app side (#112, `docs/auth-google.md`).
 *
 * The OS hands the app a Google ID token; the app passes it to Convex Auth,
 * whose `google-id-token` provider (`convex/auth.ts`) verifies it and signs in
 * that Google account. No browser, no redirect, no client secret in the app.
 *
 * Off by default. The feature turns on only in a build that sets
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, and it still needs a native module that
 * hands over the token, which is not installed yet (`docs/auth-google.md` →
 * "App wiring" names the dependency and the call). Until both exist,
 * `googleSignInConfig()` is null and the account screen stays password-only.
 *
 * Kept free of React and native imports so the root vitest run can test it.
 */

/** Must equal `GOOGLE_ID_TOKEN_PROVIDER` in `convex/auth.ts` (tested). */
export const GOOGLE_ID_TOKEN_PROVIDER = "google-id-token";

export type GoogleSignInConfig = {
  /**
   * The *web* OAuth client id. Android's Credential Manager and the Google
   * Sign-In SDK both mint the ID token for this audience; the Android client
   * id only authorises the package name and signing key.
   */
  webClientId: string;
  /** iOS OAuth client id. Absent until iOS ships (#18 follow-up). */
  iosClientId: string | null;
};

// Literal `process.env.EXPO_PUBLIC_*` reads: Metro inlines only this exact
// shape, so the values cannot be passed around as an env object.
const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

const CLIENT_ID = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/** Pure: the config for these raw values, or null when the feature is off. */
export function parseGoogleConfig(
  webClientId: string | undefined,
  iosClientId: string | undefined,
): GoogleSignInConfig | null {
  const web = webClientId?.trim() ?? "";
  if (!CLIENT_ID.test(web)) return null;
  const ios = iosClientId?.trim() ?? "";
  return { webClientId: web, iosClientId: CLIENT_ID.test(ios) ? ios : null };
}

/** This build's config; null means "do not show Google sign-in". */
export function googleSignInConfig(): GoogleSignInConfig | null {
  return parseGoogleConfig(WEB_CLIENT_ID, IOS_CLIENT_ID);
}

/**
 * Asks the OS for a Google ID token. Resolves null when the player closes the
 * account sheet, which is not an error. The implementation is the native
 * module's call (see the doc); tests pass a fake.
 */
export type GoogleIdTokenSource = (config: GoogleSignInConfig) => Promise<string | null>;

/** The shape of `useAuthActions().signIn` this needs. */
export type SignIn = (
  provider: string,
  params: { idToken: string },
) => Promise<{ signingIn: boolean }>;

export type GoogleSignInResult = "signed-in" | "cancelled" | "unavailable";

/**
 * One tap: token from the OS, then Convex. Errors from either side propagate
 * to the screen, which already maps them to friendly copy. No claim here, for
 * the same reason as the password path in `account.tsx`: `ClaimOnSignIn` on
 * `/` claims exactly once per sign-in.
 */
export async function signInWithGoogle(
  signIn: SignIn,
  getIdToken: GoogleIdTokenSource,
  config: GoogleSignInConfig | null = googleSignInConfig(),
): Promise<GoogleSignInResult> {
  if (config === null) return "unavailable";
  const idToken = await getIdToken(config);
  if (idToken === null) return "cancelled";
  const { signingIn } = await signIn(GOOGLE_ID_TOKEN_PROVIDER, { idToken });
  return signingIn ? "signed-in" : "cancelled";
}
