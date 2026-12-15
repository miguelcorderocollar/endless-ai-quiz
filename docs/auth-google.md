# Google sign-in for the app

Spike for [#112](https://github.com/miguelcorderocollar/endless-ai-quiz/issues/112),
the riskiest step in [`architecture.md` § 5](architecture.md#5-google-sign-in-only).
It decides how the Expo app (`apps/mobile`, SDK 57, React Native 0.86,
`@convex-dev/auth` 0.0.100) signs in with Google on Android, and later on iOS.
[#113](https://github.com/miguelcorderocollar/endless-ai-quiz/issues/113) ships it.

Status, 2026-12-11: the server side is built and tested in memory. The device
half waits on the owner's Google Cloud clients, listed under
[Owner steps](#owner-steps). Everything here is inert until those exist.

## Decision

**The app gets a Google ID token natively and hands it to a custom Convex Auth
provider, `google-id-token`, which verifies it on the server.** This is option
(b) in #112.

- **Server:** `convex/auth.ts` adds a `ConvexCredentials` provider. Its
  `authorize` verifies the token with `convex/lib/googleIdToken.ts` (RS256
  signature against Google's published keys, issuer, audience, expiry, verified
  email), then calls `createAccount` with Google's `sub` as the account id. Convex
  Auth then issues its own session and refresh token, exactly as it does for
  passwords. No client secret, no redirect, and no new dependency: it uses
  WebCrypto, which Convex's default runtime provides.
- **App:** `apps/mobile/src/lib/googleSignIn.ts` calls
  `signIn("google-id-token", { idToken })`. The token comes from
  `@react-native-google-signin/google-signin`, one of the two native libraries
  Expo's guide lists. The other, listed first, is
  `react-native-nitro-google-sign-in` ([Expo: Google authentication][expo-google]).
  The library is not
  installed yet, because installs were off for the spike, so its single call is
  written out under [App wiring](#app-wiring).
- **Off switch:** the server accepts no token until `GOOGLE_ID_TOKEN_AUDIENCES`
  is set on the deployment. The app shows nothing until
  `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is set in the build. Pushing this to `main`
  changes nothing for current players.

### Why not the others

| Option | Verdict | Why |
| --- | --- | --- |
| (a) A Convex Auth flow that accepts a native token | **None exists.** | Convex Auth v1 (our `0.0.x`) has OAuth providers built on Auth.js, which are redirect flows ([Convex Auth: OAuth][cva-oauth], [Google][cva-google]). Convex Auth v2, now "the current stable release" ([Convex Auth v2][cv2]), has a Google method whose API is `startSignInWithGoogle({ redirectTo })` and `completeSignInWithGoogle({ code, state })`, with no client id, audience or nonce option ([v2 Google method][cv2-google]). Accepting a native `id_token` is an open request, convex-auth [#927][cva-927], with no maintainer reply yet. Apple's twin is [#916][cva-916], which a contributor says is tracked as a feature request. |
| (b) Custom provider that verifies the ID token | **Chosen.** | It is the documented extension point in v1: `ConvexCredentials` with `authorize` returning `{ userId }`, and `createAccount` / `retrieveAccount` for the account row ([API reference: `ConvexCredentials`][cva-credentials], [`createAccount`][cva-server]; checked against `@convex-dev/auth` 0.0.100 in `node_modules`). Google lists exactly the checks to make ([Verify the Google ID token][google-verify]). Others did the same on 0.0.x: Shelvr's PR [#280][shelvr] (closed unmerged as stale, but the same design), and a #916 commenter reports "On 0.0.x a `ConvexCredentials` provider verifies the token". |
| (c) Browser OAuth with a deep link | **Fallback only.** | Works with stock Convex Auth: `signIn("google", { redirectTo })` returns a URL on native, the app opens it with `WebBrowser.openAuthSessionAsync`, reads `code` from the `endlessai://` return URL and calls `signIn("google", { code })` ([Convex community thread][discord-rn-oauth]; the React Native tab in [Convex Auth: OAuth][cva-oauth]). The cost is a browser sheet instead of the OS account picker, a client secret on the server (`AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`), and a `redirect` callback that has to accept the app scheme, which is a common source of "Invalid redirectTo" errors ([thread][discord-redirect]). |
| `expo-auth-session` Google provider | **Rejected.** | It is the same browser flow as (c), but it ends with the token on the device and none of it in Convex, so we would still need (b) to turn that token into a session. Expo's guide sends native apps to a native library instead ([Expo: Google authentication][expo-google]). |
| Credential Manager called directly (a local Expo module) | **Kept as the upgrade path.** | `GetGoogleIdOption` with `setServerClientId(<web client id>)` and `setNonce(...)` is Google's current Android API ([Credential Manager: Sign in with Google][android-siwg]). It needs Kotlin in a local module, which Shelvr wrote for the same reason. The server needs no change to switch to it: the token has the same shape and audience. |

### Which native library

Expo's guide lists two native libraries: `react-native-nitro-google-sign-in`
first, then `@react-native-google-signin/google-signin`
([Expo guide][expo-google]). It is a list, not a recommendation of either.
`@react-native-google-signin/google-signin` comes in two tiers. The free
"Original" API runs on Google's older sign-in SDKs. The paid "Universal" API runs
on Credential Manager on Android ([library docs: Original][rngs-original],
[Universal][rngs-universal]). Expo notes that Credential Manager is in the paid
tier ([Expo guide][expo-google]).

**Nonce support is unverified.** Neither library page that was reachable
documents whether a nonce can be passed. The only claim that the free tier
cannot send one is from the author of convex-auth [#927][cva-927]. Check this
before #113 settles the library.

Recommendation: **start with `@react-native-google-signin/google-signin`'s free
Original API**, unless the nitro library turns out to be the better fit when it
is installed. It has a config plugin, one API for Android and iOS, and it
returns `data.idToken`. The server accepts a token from any source with the
right audience, so moving to Universal, to nitro or to a local Credential
Manager module later changes one app function and nothing on the server. The
only server change would be issuing a nonce and checking it, which
`verifyGoogleIdToken` already supports. The owner decides when #113 lands (see
[Risks](#risks)).

## The flow

```
Player        App (Expo)                 Android / Google        Convex (auth.ts)                 Google JWKS
  |  tap "Continue with Google"            |                       |                                  |
  |------------->|                         |                       |                                  |
  |              | GoogleSignin.signIn()   |                       |                                  |
  |              | (webClientId)           |                       |                                  |
  |              |------------------------>|                       |                                  |
  |   account sheet: pick account          |                       |                                  |
  |<---------------------------------------|                       |                                  |
  |--------------------------------------->|                       |                                  |
  |              |  idToken (JWT, RS256,   |                       |                                  |
  |              |  aud = web client id)   |                       |                                  |
  |              |<------------------------|                       |                                  |
  |              | signIn("google-id-token", { idToken })          |                                  |
  |              |------------------------------------------------>| authorize():                     |
  |              |                         |                       |  audiences from env (none: refuse)|
  |              |                         |                       |  alg == RS256, kid               |
  |              |                         |                       |  key for kid (cached per isolate)|
  |              |                         |                       |--------------------------------->|
  |              |                         |                       |<---------------------------------|
  |              |                         |                       |  signature, iss, aud, exp, iat,  |
  |              |                         |                       |  email_verified                  |
  |              |                         |                       |  createAccount(provider =        |
  |              |                         |                       |   "google-id-token", id = sub)   |
  |              |                         |                       |  beforeSessionCreation (deletion)|
  |              |                         |                       |  afterUserCreated (signup limit) |
  |              | { token, refreshToken } (Convex Auth's own JWT) |                                  |
  |              |<------------------------------------------------|                                  |
  |              | stored by ConvexAuthProvider (AsyncStorage);    |                                  |
  |              | ClaimOnSignIn -> users:ensureProfile, claim     |                                  |
  |              |------------------------------------------------>|                                  |
  |  signed in   |                         |                       |                                  |
  |<-------------|                         |                       |                                  |
```

After that, Google is out of the loop. The session and its refresh are Convex
Auth's, the same as a password session. Restarting the app restores the session
from AsyncStorage, and the token refreshes through `signIn({ refreshToken })`.
The in-memory test covers both.

### What the server keys on

- **Account:** an `authAccounts` row with `provider = "google-id-token"` and
  `providerAccountId = sub`. Google's `sub` never changes. The email can change,
  so nothing is keyed on it.
- **User:** a new `users` row holding the lowercased email and the role. No
  `emailVerificationTime`, name or picture. Tier, handle and `createdAt` come
  from `users:ensureProfile` as they do for every account.
- **When Google's `email_verified` counts.** Google is the authority for an
  address only when it owns the mailbox: an `@gmail.com` address, or a Workspace
  account, whose token carries `hd`, with the address in that domain. A consumer
  Google account can be registered on any address, so for
  `boss@example.com` with no `hd`, "verified" only means that someone once
  clicked a link sent there. `isAuthoritativeGoogleEmail` in
  `convex/lib/googleIdToken.ts` encodes this rule, and the verifier returns `hd`
  and `emailAuthoritative`. The rule is used twice:
  - **Linking: none by email.** The provider does not pass `emailVerified`, so
    Convex Auth 0.0.100 never links a Google sign-in to an existing user by email
    (`defaultCreateOrUpdateUser` in `server/implementation/users.js` links only
    on a verified email). Every Google `sub` is its own user. So a Google sign-in
    cannot land in a password account somebody registered with the victim's
    address, nor in another Google account that shares a non-Gmail address.
    Moving existing password players over is a separate, explicit step
    (architecture § 5, "link or migrate"). Tests:
    `never links two Google accounts that share an email` and
    `never lands in a password account with the same, unverified, email`.
  - **Admin: only on an authoritative email.** The provider sets the role at
    creation. It is `admin` only when the email is authoritative *and* in
    `ADMIN_EMAILS`. `users:ensureProfile` backfills admin only for a user with a
    password account, so a Google account on an admin address can't get the role
    there either. Tests:
    `grants admin through Google only for an email Google is authoritative for`
    and `backfills admin only for a password account, never for a Google one`.

## Owner steps

Only the owner can do these, because they need the Google Cloud, Expo and Play
accounts. Names, not values, go in issues and PRs.

**Google Cloud** ([library guide: get config][rngs-config], [Expo guide][expo-google])

- [ ] Create a Google Cloud project for Endless AI, or reuse one.
- [ ] Set up the OAuth consent screen (Google Auth Platform → Branding /
      Audience): app name, support email, the privacy policy URL, scopes `openid`,
      `email` and `profile` only. These are non-sensitive scopes. While the
      screen is in **Testing**, only the listed test users can sign in, so add
      your own account. Publish it to **In production** before #113's prod check.
- [ ] Create an OAuth client of type **Web application**, with no redirect URIs
      (option (b) does not redirect). Its client id is the token audience. Its
      secret is not used. Keep it only if fallback (c) is ever turned on.
- [ ] Create an OAuth client of type **Android**, package `com.endlessai.quiz`, for
      each signing key that will run the app. Each needs that key's SHA-1:
  - [ ] **EAS keystore** (development and preview builds): `eas credentials -p android`
        prints the SHA-1 of the keystore EAS manages.
  - [ ] **Play app signing key** (store installs): Play Console → the app →
        Test and release → Setup → App integrity → App signing key certificate.
        Play re-signs the AAB, so the EAS upload key's SHA-1 alone does not
        work for store installs.
  - [ ] **Local debug keystore**, only for the local APK loop
        (`npm run build:apk`, signed with the debug keystore):
        `keytool -list -v -keystore apps/mobile/android/app/debug.keystore -alias androiddebugkey -storepass android -keypass android`.
- [ ] Later, for iOS: an **iOS** client for bundle id `com.endlessai.quiz`. Its
      reversed client id is the `iosUrlScheme`. iOS also needs Sign in with
      Apple (App Store guideline 4.8, architecture § 5).

A missing or wrong SHA-1 is the most common failure, and it shows up as
`DEVELOPER_ERROR` on the device. The Android client is never referenced in code.
Google matches the package name and certificate itself.

**Convex** (dev first, prod only for #113)

- [ ] `npx convex env set GOOGLE_ID_TOKEN_AUDIENCES "<web client id>" --deployment careful-salmon-552`.
      Comma-separate to add the iOS client id later.
- [ ] Production (`moonlit-blackbird-812`) waits until #113.
- [ ] Not needed for this decision: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` and a
      `redirect` callback for `endlessai://`. Those are fallback (c) only.

**App build**

- [ ] `npx expo install @react-native-google-signin/google-signin` in
      `apps/mobile` (owner or an agent with installs on), then add the config
      plugin to `app.json` (see [App wiring](#app-wiring)).
- [ ] Set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in `apps/mobile/.env` for local
      runs, and as an EAS environment variable for the development and preview
      profiles. It is a public client id, not a secret.
- [ ] Build a development client: `eas build -p android --profile development`.
      This is a native module, so Expo Go cannot run it.

**Device check** (#112's remaining acceptance criteria)

- [ ] Sign in on a physical Android phone. `users:me` returns the user (the
      masthead shows the handle; `npx convex data users --deployment careful-salmon-552`
      shows the row).
- [ ] Kill and reopen the app. It is still signed in. After the access token's
      lifetime, it is still signed in (refresh).
- [ ] Record the screen or keep a step log for the PR.

## App wiring

Written against the library's documented API ([Expo setup][rngs-expo],
[Original API][rngs-original]). It is not compiled, because the module is not
installed.

`app.json`, in `plugins`. The plugin wants `iosUrlScheme` when there is no
Firebase config. Use the iOS client's reversed id once it exists:

```json
["@react-native-google-signin/google-signin", {
  "iosUrlScheme": "com.googleusercontent.apps.<ios-client-id-prefix>"
}]
```

The token source, the one function `signInWithGoogle` needs:

```ts
import {
  GoogleSignin,
  isSuccessResponse,
} from "@react-native-google-signin/google-signin";

import type { GoogleIdTokenSource } from "@/lib/googleSignIn";

export const nativeGoogleIdToken: GoogleIdTokenSource = async (config) => {
  GoogleSignin.configure({
    webClientId: config.webClientId, // makes the token's aud the web client id
    iosClientId: config.iosClientId ?? undefined,
  });
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();
  if (!isSuccessResponse(response)) return null; // closed the sheet
  return response.data.idToken; // null only if webClientId is missing
};
```

On the account screen (#113, one "Continue with Google" button, shown only when
`googleSignInConfig()` is not null):

```ts
const result = await signInWithGoogle(signIn, nativeGoogleIdToken);
if (result === "signed-in") router.dismissTo("/");
```

On sign-out, also call `GoogleSignin.signOut()`, so the next tap shows the
account picker instead of silently reusing the last account.

## Risks

1. **Convex Auth v2.** v2 is stable, and v1 "will receive security updates
   while we work to close some feature gaps in v2" ([v2][cv2],
   [migrating from v1][cv2-migrate]). Our provider uses v1's `ConvexCredentials`.
   v2 has no equivalent for native tokens yet (#927). A commenter on #916 says
   the same flow on v2 "needs internal session APIs". So staying on 0.0.x is
   part of this decision. Migrate once #927 ships. Accounts are keyed by Google
   `sub`, which any migration can carry over.
2. **No nonce yet: replay until `exp`.** The server does not issue a nonce
   today, whatever library the app uses. So a stolen ID token can be replayed
   until it expires (Google's are short-lived, about an hour). The audience check stops
   tokens minted for other apps, the token only ever travels over TLS to Convex,
   and it signs in only as its own owner. Closing the gap means Universal (paid)
   or a local Credential Manager module, plus `nonce` in `verifyGoogleIdToken`.
   That would need a server-issued nonce (a small mutation) so that the client
   cannot choose it. Whether the free library can pass a nonce is unverified
   (see *Which native library*).
   Also unchecked, and low risk: `azp`, which on Android is the Android client
   id (Google's guidance is the `aud` check, which is made), and `nbf`, which
   Google ID tokens do not rely on (`iat` is checked).
3. **The free library's Android SDK is Google's legacy one.** Google steers new
   work to Credential Manager ([Android guide][android-siwg]). If the legacy SDK
   is switched off, the token source moves to Universal or a local module. The
   server does not change.
4. **Signing-key drift.** Every new keystore (a new EAS keystore, Play app
   signing, the local debug key) needs its SHA-1 in an Android client, or that
   build fails with `DEVELOPER_ERROR`.
5. **Google's key endpoint down.** Sign-in fails closed with "Google sign-in
   failed. Try again." Keys are cached per Convex isolate for the `max-age`
   Google sends. An unknown `kid` refetches at most once a minute, so made-up
   kids cannot cause a fetch storm.
6. **Existing password players.** They are not linked automatically (see
   *Linking*). Until the migration step, the same person can have a password
   account and a Google account with separate stats.
7. **Privacy and the Play data-safety form.** We now store the Google account's
   email. The privacy policy and Play's data-safety form must say so (#113 / the
   Play listing).
8. **Sign-ups count against `signUpGlobal`.** A new Google account runs the same
   `afterUserCreatedOrUpdated` limit as a password sign-up, so a launch spike can
   hit it. This is the intended behaviour. Revisit the limit before a public
   launch.

## What was verified here, and how

- `convex/googleIdToken.test.ts`: the verifier with a throwaway RSA key. It checks
  acceptance, foreign audience, no audience configured, array audience, forged
  key, tampered payload, `alg: none`/`HS256`, issuer, expiry with skew, `iat` in
  the future, unverified email, nonce, garbage input, and the key cache's refetch
  rules. A one-character, truncated or blank signature is rejected as
  `signature`. Mutating the verifier's `catch` to accept fails that test. Also
  the Gmail-or-`hd` authority rule. Then the whole Convex Auth path in memory (convex-test): sign-in,
  `users:ensureProfile`, `users:me`, a second sign-in reaching the same user,
  token refresh, inert without the env var, foreign-audience and expired tokens
  rejected with no user created, no linking into a password account or between
  two Google accounts sharing an email, and admin only on an authoritative email.
- `apps/mobile/src/lib/googleSignIn.test.ts`: the flag, cancel, the provider id
  the app sends (also asserted equal to the server's constant), and a server
  refusal reaching the screen.
- Not verified: a real Google token on a device. That needs the owner steps
  above.

## Sources

Read on 2026-12-11. The pages marked † could not be fetched from the research
environment, so their facts come from search excerpts and the installed package
source. Re-check them when doing the owner steps.

[cv2]: https://docs.convex.dev/auth/convex-auth
[cv2-migrate]: https://docs.convex.dev/auth/convex-auth/migrating/from-convex-auth-v1
[cv2-google]: https://docs.convex.dev/convex-auth-api/methods/google/server
[cva-927]: https://github.com/convex/convex-auth/issues/927
[cva-916]: https://github.com/convex/convex-auth/issues/916
[cva-oauth]: https://labs.convex.dev/auth/config/oauth
[cva-google]: https://labs.convex.dev/auth/config/oauth/google
[cva-credentials]: https://labs.convex.dev/auth/api_reference/providers/ConvexCredentials
[cva-server]: https://labs.convex.dev/auth/api_reference/server
[discord-rn-oauth]: https://discord-questions.convex.dev/m/1262826743882846238
[discord-redirect]: https://discord-questions.convex.dev/m/1279201137462870171
[shelvr]: https://github.com/ashish921998/shelvr/pull/280
[expo-google]: https://docs.expo.dev/guides/google-authentication/
[rngs-expo]: https://react-native-google-signin.github.io/docs/setting-up/expo
[rngs-original]: https://react-native-google-signin.github.io/docs/original
[rngs-universal]: https://react-native-google-signin.github.io/docs/one-tap
[rngs-config]: https://react-native-google-signin.github.io/docs/setting-up/get-config-file
[google-verify]: https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
[android-siwg]: https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation

- Convex Auth v2: [overview][cv2], [migrating from v1][cv2-migrate], [Google method][cv2-google]
- convex-auth issues [#927][cva-927] (native Google `id_token`) and [#916][cva-916] (native Apple)
- Convex Auth v1 (labs) †: [OAuth][cva-oauth], [Google][cva-google], [API reference: ConvexCredentials][cva-credentials], [API reference: server (`createAccount`)][cva-server]
- Convex community: [React Native OAuth with `openAuthSessionAsync`][discord-rn-oauth], [Invalid redirectTo on native][discord-redirect]
- Prior art: [Shelvr PR #280][shelvr]
- Expo †: [Using Google authentication][expo-google]
- `@react-native-google-signin/google-signin` †: [Expo setup][rngs-expo], [Original][rngs-original], [Universal][rngs-universal], [Get config][rngs-config]
- Google †: [Verify the Google ID token on your server side][google-verify], [Credential Manager: Sign in with Google][android-siwg]
- Local: `@convex-dev/auth` 0.0.100 source in `node_modules`:
  `server/implementation/mutations/createAccountFromCredentials.js` and
  `server/implementation/users.js`, for the account and linking rules
