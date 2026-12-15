import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GOOGLE_ID_TOKEN_PROVIDER as APP_PROVIDER_ID } from "../apps/mobile/src/lib/googleSignIn";
import { api } from "./_generated/api";
import { GOOGLE_ID_TOKEN_PROVIDER } from "./auth";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

import {
  GoogleIdTokenError,
  googleKeyLookup,
  isAuthoritativeGoogleEmail,
  parseAudiences,
  verifyGoogleIdToken,
  type KeyLookup,
  type VerifyOptions,
} from "./lib/googleIdToken";

/**
 * A throwaway RSA key stands in for Google's. Tokens are signed here exactly
 * as Google signs them (RS256 over `header.payload`), so the verifier runs its
 * real WebCrypto path and never contacts Google.
 */
function googleTestKey(kid = "test-kid") {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: "jwk" }) as JsonWebKey), kid, alg: "RS256", use: "sig" };
  return { kid, privateKey, jwk };
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function signGoogleToken(
  key: { kid: string; privateKey: KeyObject },
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {},
): string {
  const head = b64({ alg: "RS256", typ: "JWT", kid: key.kid, ...header });
  const body = b64(claims);
  const signature = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key.privateKey);
  return `${head}.${body}.${signature.toString("base64url")}`;
}

const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const WEB_CLIENT = "123-web.apps.googleusercontent.com";

function googleClaims(overrides: Record<string, unknown> = {}, now = NOW) {
  const iat = Math.floor(now / 1000) - 10;
  return {
    iss: "https://accounts.google.com",
    azp: "123-android.apps.googleusercontent.com",
    aud: WEB_CLIENT,
    sub: "109876543210",
    email: "Player@Example.com",
    email_verified: true,
    iat,
    exp: iat + 3600,
    ...overrides,
  };
}

const key = googleTestKey();
const keys: KeyLookup = async (kid) => (kid === key.kid ? key.jwk : null);
const options: VerifyOptions = { audiences: [WEB_CLIENT], keys, now: NOW };

async function reason(token: unknown, opts = options) {
  try {
    await verifyGoogleIdToken(token, opts);
    return "accepted";
  } catch (error) {
    if (error instanceof GoogleIdTokenError) return error.reason;
    throw error;
  }
}

describe("verifyGoogleIdToken", () => {
  it("accepts a token Google signed for our client and returns the identity", async () => {
    await expect(verifyGoogleIdToken(signGoogleToken(key, googleClaims()), options)).resolves.toEqual({
      sub: "109876543210",
      email: "player@example.com",
      aud: WEB_CLIENT,
      hd: null,
      emailAuthoritative: false,
    });
  });

  it("accepts both issuer spellings Google uses", async () => {
    const token = signGoogleToken(key, googleClaims({ iss: "accounts.google.com" }));
    expect(await reason(token)).toBe("accepted");
  });

  it("rejects a token issued to another app (foreign audience)", async () => {
    const token = signGoogleToken(key, googleClaims({ aud: "999-other.apps.googleusercontent.com" }));
    expect(await reason(token)).toBe("audience");
  });

  it("rejects everything when no audience is configured", async () => {
    expect(await reason(signGoogleToken(key, googleClaims()), { ...options, audiences: [] })).toBe(
      "audience",
    );
  });

  it("rejects an array audience even if it contains ours", async () => {
    const token = signGoogleToken(key, googleClaims({ aud: [WEB_CLIENT] }));
    expect(await reason(token)).toBe("audience");
  });

  it("rejects a token signed by a key Google does not publish", async () => {
    const forger = googleTestKey("test-kid"); // same kid, different key
    expect(await reason(signGoogleToken(forger, googleClaims()))).toBe("signature");
    expect(await reason(signGoogleToken(googleTestKey("other"), googleClaims()))).toBe("unknown-key");
  });

  it("rejects a malformed, truncated or blank signature as a bad signature", async () => {
    const [h, b, sig] = signGoogleToken(key, googleClaims()).split(".");
    for (const bad of ["A", "AAAA", "", sig!.slice(0, -4), "!!"]) {
      expect(await reason(`${h}.${b}.${bad}`)).toBe("signature");
    }
  });

  it("returns the Workspace domain and whether Google is authoritative for the email", async () => {
    const gmail = await verifyGoogleIdToken(
      signGoogleToken(key, googleClaims({ email: "Someone@Gmail.com" })),
      options,
    );
    expect(gmail).toMatchObject({ email: "someone@gmail.com", hd: null, emailAuthoritative: true });
    const workspace = await verifyGoogleIdToken(
      signGoogleToken(key, googleClaims({ email: "boss@corp.example", hd: "Corp.Example" })),
      options,
    );
    expect(workspace).toMatchObject({ hd: "corp.example", emailAuthoritative: true });
  });

  it("rejects a tampered payload", async () => {
    const [h, , s] = signGoogleToken(key, googleClaims()).split(".");
    const forged = `${h}.${b64(googleClaims({ sub: "someone-else" }))}.${s}`;
    expect(await reason(forged)).toBe("signature");
  });

  it("refuses alg none and HS256 before looking at a key", async () => {
    const lookup = vi.fn(keys);
    const [, body] = signGoogleToken(key, googleClaims()).split(".");
    const none = `${b64({ alg: "none", kid: key.kid })}.${body}.`;
    const hs = `${b64({ alg: "HS256", kid: key.kid })}.${body}.c2ln`;
    expect(await reason(none, { ...options, keys: lookup })).toBe("algorithm");
    expect(await reason(hs, { ...options, keys: lookup })).toBe("algorithm");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("rejects another issuer", async () => {
    const token = signGoogleToken(key, googleClaims({ iss: "https://evil.example.com" }));
    expect(await reason(token)).toBe("issuer");
  });

  it("rejects an expired token, with a minute of clock skew", async () => {
    const past = Math.floor(NOW / 1000) - 3600;
    expect(await reason(signGoogleToken(key, googleClaims({ iat: past - 10, exp: past })))).toBe("expired");
    const justExpired = Math.floor(NOW / 1000) - 30;
    expect(await reason(signGoogleToken(key, googleClaims({ exp: justExpired })))).toBe("accepted");
    expect(await reason(signGoogleToken(key, googleClaims({ exp: undefined })))).toBe("expired");
  });

  it("rejects a token issued in the future", async () => {
    const future = Math.floor(NOW / 1000) + 3600;
    expect(await reason(signGoogleToken(key, googleClaims({ iat: future, exp: future + 3600 })))).toBe(
      "not-yet-valid",
    );
  });

  it("requires a verified email", async () => {
    expect(await reason(signGoogleToken(key, googleClaims({ email_verified: false })))).toBe("email");
    expect(await reason(signGoogleToken(key, googleClaims({ email: undefined })))).toBe("email");
    expect(await reason(signGoogleToken(key, googleClaims({ email_verified: "true" })))).toBe("accepted");
  });

  it("checks the nonce only when one is expected", async () => {
    const token = signGoogleToken(key, googleClaims({ nonce: "n-1" }));
    expect(await reason(token, { ...options, nonce: "n-1" })).toBe("accepted");
    expect(await reason(token, { ...options, nonce: "n-2" })).toBe("nonce");
    expect(await reason(signGoogleToken(key, googleClaims()), { ...options, nonce: "n-1" })).toBe("nonce");
  });

  it("rejects garbage without throwing anything else", async () => {
    for (const junk of [undefined, 42, "", "a.b", "a.b.c.d", "!!.??.$$", "x".repeat(9000)]) {
      expect(await reason(junk)).toBe("malformed");
    }
  });
});

describe("isAuthoritativeGoogleEmail", () => {
  it("trusts Gmail, and Workspace addresses inside their hd domain only", () => {
    expect(isAuthoritativeGoogleEmail("a@gmail.com", null)).toBe(true);
    expect(isAuthoritativeGoogleEmail("a@GMAIL.COM", null)).toBe(true);
    expect(isAuthoritativeGoogleEmail("boss@example.com", null)).toBe(false);
    expect(isAuthoritativeGoogleEmail("boss@example.com", "example.com")).toBe(true);
    expect(isAuthoritativeGoogleEmail("boss@example.com", "other.com")).toBe(false);
    expect(isAuthoritativeGoogleEmail("a@notgmail.com", null)).toBe(false);
    expect(isAuthoritativeGoogleEmail("a@evil-gmail.com", null)).toBe(false);
    expect(isAuthoritativeGoogleEmail("boss@sub.example.com", "example.com")).toBe(false);
  });
});

describe("parseAudiences", () => {
  it("splits, trims and drops empties; unset is empty", () => {
    expect(parseAudiences(undefined)).toEqual([]);
    expect(parseAudiences("")).toEqual([]);
    expect(parseAudiences(" a.apps , ,b.apps ")).toEqual(["a.apps", "b.apps"]);
  });
});

describe("googleKeyLookup", () => {
  const jwks = (body: unknown, maxAge = 100) =>
    new Response(JSON.stringify(body), { headers: { "cache-control": `public, max-age=${maxAge}` } });

  it("caches for max-age, and refetches once for an unknown kid", async () => {
    let clock = 0;
    const fetchJwks = vi.fn(async () => jwks({ keys: [key.jwk] }));
    const lookup = googleKeyLookup(fetchJwks, () => clock);

    expect(await lookup(key.kid)).toEqual(key.jwk);
    expect(await lookup(key.kid)).toEqual(key.jwk);
    expect(fetchJwks).toHaveBeenCalledTimes(1);

    // Unknown kid right after a fetch: no refetch within the minute.
    expect(await lookup("rotated")).toBeNull();
    expect(fetchJwks).toHaveBeenCalledTimes(1);

    // After a minute: one refetch (a rotation shows up), then quiet again.
    clock = 61_000;
    expect(await lookup("rotated")).toBeNull();
    expect(await lookup("rotated-again")).toBeNull();
    expect(fetchJwks).toHaveBeenCalledTimes(2);

    clock = 200_000; // past max-age of the last fetch
    expect(await lookup(key.kid)).toEqual(key.jwk);
    expect(fetchJwks).toHaveBeenCalledTimes(3);
  });

  it("fails loudly when Google's key endpoint fails", async () => {
    const lookup = googleKeyLookup(async () => new Response("", { status: 503 }));
    await expect(lookup("any")).rejects.toThrow(/503/);
  });
});

/**
 * The whole sign-in through Convex Auth, in memory (convex-test): the app's
 * `signIn("google-id-token", { idToken })` call, the provider, account
 * creation, `users:me` and token refresh. Google's key endpoint is stubbed with
 * the test key, so nothing leaves the process.
 */
describe("google-id-token provider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function setup(audiences: string | undefined, adminEmails = "") {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    vi.stubEnv("CONVEX_SITE_URL", "https://auth-test.invalid");
    vi.stubEnv("ADMIN_EMAILS", adminEmails);
    if (audiences !== undefined) vi.stubEnv("GOOGLE_ID_TOKEN_AUDIENCES", audiences);
    const fetchJwks = vi.fn(
      async () =>
        new Response(JSON.stringify({ keys: [key.jwk] }), {
          headers: { "cache-control": "public, max-age=3600" },
        }),
    );
    vi.stubGlobal("fetch", fetchJwks);
    const t = convexTest(schema, import.meta.glob("./**/*.*s"));
    rateLimiterTest.register(t);
    return t;
  }

  const live = (overrides: Record<string, unknown> = {}) =>
    signGoogleToken(key, googleClaims(overrides, Date.now()));

  const signInWith = (t: ReturnType<typeof setup>, idToken: unknown) =>
    t.action(api.auth.signIn, { provider: GOOGLE_ID_TOKEN_PROVIDER, params: { idToken } as never });

  it("is the provider id the app signs in with", () => {
    expect(APP_PROVIDER_ID).toBe(GOOGLE_ID_TOKEN_PROVIDER);
  });

  it("signs in, returns the user from users:me, and refreshes", async () => {
    const t = setup(`other.apps.googleusercontent.com, ${WEB_CLIENT}`);
    const first = await signInWith(t, live());
    expect(first.tokens).toBeTruthy();
    const claims = JSON.parse(Buffer.from(first.tokens!.token.split(".")[1]!, "base64url").toString()) as {
      sub: string;
    };
    const userId = claims.sub.split("|")[0] as Id<"users">;

    const asUser = t.withIdentity({ subject: `${userId}|session`, issuer: "https://auth-test.invalid" });
    await asUser.mutation(api.users.ensureProfile, {});
    expect(await asUser.query(api.users.me, {})).toMatchObject({ role: "user", isAnonymous: false });

    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(user).toMatchObject({ email: "player@example.com", role: "user" });

    // A second sign-in with the same Google account is the same user.
    const again = await signInWith(t, live({ email: "player@example.com" }));
    expect(again.tokens!.token.length).toBeGreaterThan(0);
    const accounts = await t.run((ctx) => ctx.db.query("authAccounts").collect());
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ provider: GOOGLE_ID_TOKEN_PROVIDER, providerAccountId: "109876543210" });

    const refreshed = await t.action(api.auth.signIn, { refreshToken: again.tokens!.refreshToken });
    expect(refreshed.tokens).toBeTruthy();
  });

  it("is inert while GOOGLE_ID_TOKEN_AUDIENCES is unset", async () => {
    const t = setup(undefined);
    await expect(signInWith(t, live())).rejects.toThrow(/not available/);
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(0);
  });

  it("rejects a foreign-audience, expired or unsigned token and creates nobody", async () => {
    const t = setup(WEB_CLIENT);
    await expect(signInWith(t, live({ aud: "999-other.apps.googleusercontent.com" }))).rejects.toThrow(
      /Google sign-in failed/,
    );
    const past = Math.floor(Date.now() / 1000) - 7200;
    await expect(signInWith(t, live({ iat: past, exp: past + 3600 }))).rejects.toThrow(/Google sign-in failed/);
    await expect(signInWith(t, "not-a-token")).rejects.toThrow(/Google sign-in failed/);
    await expect(signInWith(t, undefined)).rejects.toThrow(/Google sign-in failed/);
    expect(await t.run((ctx) => ctx.db.query("users").collect())).toHaveLength(0);
  });

  it("never links two Google accounts that share an email", async () => {
    const t = setup(WEB_CLIENT);
    // A Gmail address too: even where Google is authoritative, the account is
    // the `sub`, and a second `sub` is a second user.
    for (const email of ["shared@example.com", "shared@gmail.com"]) {
      await signInWith(t, live({ sub: `a-${email}`, email }));
      await signInWith(t, live({ sub: `b-${email}`, email }));
    }
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(4);
    expect(users.every((u) => u.emailVerificationTime === undefined)).toBe(true);
  });

  it("grants admin through Google only for an email Google is authoritative for", async () => {
    const t = setup(WEB_CLIENT, "boss@example.com,boss@gmail.com,boss@corp.example");
    const roleAfterSignIn = async (claims: Record<string, unknown>) => {
      const { tokens } = await signInWith(t, live(claims));
      const sub = JSON.parse(Buffer.from(tokens!.token.split(".")[1]!, "base64url").toString()) as {
        sub: string;
      };
      const asUser = t.withIdentity({ subject: sub.sub, issuer: "https://auth-test.invalid" });
      await asUser.mutation(api.users.ensureProfile, {});
      return (await asUser.query(api.users.me, {}))!.role;
    };
    // A consumer Google account registered on someone else's address.
    expect(await roleAfterSignIn({ sub: "squatter", email: "boss@example.com" })).toBe("user");
    expect(await roleAfterSignIn({ sub: "gmail", email: "boss@gmail.com" })).toBe("admin");
    expect(await roleAfterSignIn({ sub: "workspace", email: "boss@corp.example", hd: "corp.example" })).toBe(
      "admin",
    );
  });

  it("backfills admin only for a password account, never for a Google one", async () => {
    const t = setup(WEB_CLIENT, "boss@example.com");
    const { tokens } = await signInWith(t, live({ sub: "squatter", email: "boss@example.com" }));
    const subject = (
      JSON.parse(Buffer.from(tokens!.token.split(".")[1]!, "base64url").toString()) as { sub: string }
    ).sub;
    const userId = subject.split("|")[0] as Id<"users">;
    // A row without a role (a legacy row, or a future provider that sets none).
    await t.run((ctx) => ctx.db.patch(userId, { role: undefined }));
    const asUser = t.withIdentity({ subject, issuer: "https://auth-test.invalid" });
    await asUser.mutation(api.users.ensureProfile, {});
    expect((await asUser.query(api.users.me, {}))!.role).toBe("user");
  });

  it("never lands in a password account with the same, unverified, email", async () => {
    const t = setup(WEB_CLIENT);
    await t.action(api.auth.signIn, {
      provider: "password",
      params: { email: "player@example.com", password: "squatter-password", flow: "signUp" },
    });
    await signInWith(t, live());
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(2);
  });
});
