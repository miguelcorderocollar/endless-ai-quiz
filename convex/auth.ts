import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { Password } from "@convex-dev/auth/providers/Password";
import {
  convexAuth,
  createAccount,
  type ConvexAuthConfig,
} from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import { z } from "zod";

import type { DataModel } from "./_generated/dataModel";
import { env } from "./_generated/server";
import { isAdminEmail } from "./access";
import {
  GoogleIdTokenError,
  googleKeyLookup,
  parseAudiences,
  verifyGoogleIdToken,
} from "./lib/googleIdToken";
import { rateLimiter } from "./rateLimits";

const EmailSchema = z.object({ email: z.string().trim().toLowerCase().email() });

/**
 * Password-first auth (issue #2). No email infra in v1: signup/signin work
 * with email + password only. Password reset and email verification need
 * Resend + a sending domain — both deferred until magic links land.
 *
 * Role is assigned here, server-side, from ADMIN_EMAILS. Never accept `role`
 * from client params.
 */
const PasswordWithRole = Password<DataModel>({
  profile(params) {
    const parsed = EmailSchema.safeParse(params);
    if (!parsed.success) throw new ConvexError("Enter a valid email address.");
    const email = parsed.data.email;
    return {
      email,
      role: isAdminEmail(email) ? ("admin" as const) : ("user" as const),
      tier: "free" as const,
      createdAt: Date.now(),
    };
  },
  validatePasswordRequirements(password: string) {
    if (password.length < 8) throw new ConvexError("Password needs 8+ characters.");
  },
});

/** The provider id the app passes to `signIn` for native Google (#112). */
export const GOOGLE_ID_TOKEN_PROVIDER = "google-id-token";

const googleKeys = googleKeyLookup();

/**
 * Native Google sign-in (#112, `docs/auth-google.md`). The app gets a Google
 * ID token from the OS account sheet and calls
 * `signIn("google-id-token", { idToken })`; this verifies it against Google's
 * keys and signs in the account keyed by Google's `sub`.
 *
 * Inert until `GOOGLE_ID_TOKEN_AUDIENCES` is set on the deployment: with no
 * accepted client ids every token fails the audience check, so pushing this
 * to production changes nothing for anyone.
 *
 * Linking: none by email. Each Google account (`sub`) is its own user, so a
 * Google sign-in never lands in a password account someone registered with the
 * victim's address, nor in another Google account sharing a non-Gmail address.
 * Admin: only when Google is authoritative for the email (`@gmail.com`, or a
 * Workspace `hd` domain) and it is in `ADMIN_EMAILS`. Tier and handle come from
 * `users:ensureProfile` as for every account.
 */
const GoogleIdToken = ConvexCredentials<DataModel>({
  id: GOOGLE_ID_TOKEN_PROVIDER,
  async authorize(params, ctx) {
    const audiences = parseAudiences(env.GOOGLE_ID_TOKEN_AUDIENCES);
    if (audiences.length === 0) {
      throw new ConvexError("Google sign-in is not available yet.");
    }
    let identity;
    try {
      identity = await verifyGoogleIdToken(params.idToken, {
        audiences,
        keys: googleKeys,
        now: Date.now(),
      });
    } catch (cause) {
      if (cause instanceof GoogleIdTokenError) {
        // The reason goes to the log, not the client: the client only needs to
        // know to try again.
        console.warn(cause.message);
        throw new ConvexError("Google sign-in failed. Try again.");
      }
      throw cause;
    }
    // No `emailVerified`: Convex Auth 0.0.100 would then link this Google
    // account to any existing user with the same verified email, and Google's
    // `email_verified` is only authoritative for Gmail and Workspace (`hd`)
    // addresses. Every Google `sub` is its own user. The role is set here, at
    // creation, so `users:ensureProfile` never derives it from this email.
    const { user } = await createAccount(ctx, {
      provider: GOOGLE_ID_TOKEN_PROVIDER,
      account: { id: identity.sub },
      profile: {
        email: identity.email,
        role: identity.emailAuthoritative && isAdminEmail(identity.email) ? "admin" : "user",
      },
    });
    return { userId: user._id };
  },
});

export const authCallbacks: NonNullable<ConvexAuthConfig["callbacks"]> = {
  async beforeSessionCreation(ctx, { userId }) {
    const user = await ctx.db.get(userId);
    if (!user || user.deletionStartedAt !== undefined) {
      throw new ConvexError("Account unavailable or being deleted.");
    }
  },
  async afterUserCreatedOrUpdated(ctx, { existingUserId }) {
    if (existingUserId !== null) return;
    // This callback and account creation share a transaction. A refusal rolls
    // back the user, account and quota consumption together.
    await rateLimiter.limit(ctx, "signUpGlobal", { throws: true });
  },
};

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [PasswordWithRole, GoogleIdToken],
  callbacks: authCallbacks,
});
