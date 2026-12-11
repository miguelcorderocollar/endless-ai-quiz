import { describe, expect, it, vi } from "vitest";

import {
  GOOGLE_ID_TOKEN_PROVIDER,
  googleSignInConfig,
  parseGoogleConfig,
  signInWithGoogle,
} from "./googleSignIn";

const WEB = "123456-abc123.apps.googleusercontent.com";
const IOS = "123456-ios456.apps.googleusercontent.com";

describe("parseGoogleConfig", () => {
  it("is off without a well-formed web client id", () => {
    expect(parseGoogleConfig(undefined, undefined)).toBeNull();
    expect(parseGoogleConfig("", IOS)).toBeNull();
    expect(parseGoogleConfig("not-a-client-id", undefined)).toBeNull();
  });

  it("reads the web client id and an optional iOS one", () => {
    expect(parseGoogleConfig(` ${WEB} `, undefined)).toEqual({ webClientId: WEB, iosClientId: null });
    expect(parseGoogleConfig(WEB, IOS)).toEqual({ webClientId: WEB, iosClientId: IOS });
    expect(parseGoogleConfig(WEB, "junk")).toEqual({ webClientId: WEB, iosClientId: null });
  });

  it("is off in this repo's builds until the owner sets the env var", () => {
    expect(googleSignInConfig()).toBeNull();
  });
});

describe("signInWithGoogle", () => {
  const config = parseGoogleConfig(WEB, undefined);

  it("passes the OS token to the google-id-token provider", async () => {
    const signIn = vi.fn(async () => ({ signingIn: true }));
    const getIdToken = vi.fn(async () => "header.payload.sig");
    await expect(signInWithGoogle(signIn, getIdToken, config)).resolves.toBe("signed-in");
    expect(getIdToken).toHaveBeenCalledWith(config);
    expect(signIn).toHaveBeenCalledWith(GOOGLE_ID_TOKEN_PROVIDER, { idToken: "header.payload.sig" });
  });

  it("does nothing when the player closes the account sheet", async () => {
    const signIn = vi.fn(async () => ({ signingIn: true }));
    await expect(signInWithGoogle(signIn, async () => null, config)).resolves.toBe("cancelled");
    expect(signIn).not.toHaveBeenCalled();
  });

  it("does nothing when the build has no Google config", async () => {
    const signIn = vi.fn(async () => ({ signingIn: true }));
    const getIdToken = vi.fn(async () => "t");
    await expect(signInWithGoogle(signIn, getIdToken, null)).resolves.toBe("unavailable");
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it("lets a server refusal reach the screen", async () => {
    const signIn = vi.fn(async () => {
      throw new Error("Google sign-in failed. Try again.");
    });
    await expect(signInWithGoogle(signIn, async () => "t", config)).rejects.toThrow(/Google sign-in failed/);
  });
});
