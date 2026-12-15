import { SIGN_IN_REQUIRED } from "../src/lib/answers/errors";
import { ConvexError } from "convex/values";
import { getAuthSessionId, getAuthUserId } from "@convex-dev/auth/server";

import { env } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

/**
 * The one place that asks "who is calling" (#179). Functions never call
 * `getAuthUserId` themselves: they pick `optionalUser` (guests allowed),
 * `requireUser` (signed-in, non-anonymous, not being deleted) or
 * `requireAdmin`. Every sign-in refusal uses the shared `SIGN_IN_REQUIRED`
 * wire message that installed clients retry on.
 */

type Ctx = QueryCtx | MutationCtx;

/** Lowercased admin emails from the typed backend env. Empty = no admins. */
export function adminEmails(): string[] {
  return (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
}

export function isAdminEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  return adminEmails().includes(email.toLowerCase());
}

/**
 * The calling auth user id, or null for a guest. No account checks: a read
 * that tolerates guests answers for any authenticated id, as it always has.
 */
export async function optionalUser(ctx: Ctx): Promise<Id<"users"> | null> {
  return await getAuthUserId(ctx);
}

/** Like `optionalUser`, but a guest gets `SIGN_IN_REQUIRED`. */
export async function requireAuthUserId(ctx: Ctx): Promise<Id<"users">> {
  const userId = await optionalUser(ctx);
  if (!userId) throw new ConvexError(SIGN_IN_REQUIRED);
  return userId;
}

/** The current auth session id, or null. Used for the recent-sign-in check. */
export async function currentSessionId(ctx: Ctx) {
  return await getAuthSessionId(ctx);
}

/** The caller's user doc, or throws unless signed in with a usable account. */
export async function requireUserDoc(ctx: Ctx): Promise<Doc<"users">> {
  const userId = await requireAuthUserId(ctx);
  const user = await ctx.db.get(userId);
  if (!user || user.deletionStartedAt !== undefined) {
    throw new ConvexError("Account unavailable or being deleted.");
  }
  if (user.isAnonymous) throw new ConvexError(SIGN_IN_REQUIRED);
  return user;
}

/** Throws unless the caller is signed in. Returns the user id. */
export async function requireUser(ctx: Ctx): Promise<Id<"users">> {
  return (await requireUserDoc(ctx))._id;
}

/** Throws unless the caller is signed in with role "admin". Reads the user once. */
export async function requireAdmin(ctx: Ctx): Promise<Id<"users">> {
  const user = await requireUserDoc(ctx);
  if (user.role !== "admin") throw new ConvexError("Admin only.");
  return user._id;
}
