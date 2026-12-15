import { ConvexError, v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";
import {
  currentSessionId, isAdminEmail, optionalUser, requireAuthUserId, requireUser, requireUserDoc,
} from "./access";
import {
  deleteResetBatch, historyStart, rebuildMissingStats, scheduleResetBatch, userEvents,
} from "./lib/history";
import { rateLimiter } from "./rateLimits";
import { roleValidator } from "./schema";
import { STARTING_ELO } from "../src/lib/quiz/elo";

import { beginUserDeletion, deleteUserBatch } from "./lib/deleteUser";
import { removeRollups } from "./lib/rollups";

const HANDLE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function randomHandle(): string {
  let suffix = "";
  for (let i = 0; i < 4; i++) {
    suffix += HANDLE_ALPHABET[Math.floor(Math.random() * HANDLE_ALPHABET.length)];
  }
  return `player-${suffix}`;
}

/** Current signed-in profile, or null for guests. */
export const me = query({
  args: {},
  returns: v.union(v.null(), v.object({
    handle: v.union(v.string(), v.null()),
    displayName: v.union(v.string(), v.null()),
    role: roleValidator,
    isAnonymous: v.boolean(),
  })),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user) return null;
    return {
      handle: user.handle ?? null,
      displayName: user.displayName ?? null,
      role: user.role ?? "user",
      isAnonymous: user.isAnonymous ?? false,
    };
  },
});

/**
 * Backfills profile defaults for rows auth created without them (anonymous
 * sign-in, or signups predating a field). Only fills missing fields — it
 * never overwrites role/tier, so it cannot escalate. Idempotent.
 */
export const ensureProfile = mutation({
  args: {},
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new ConvexError("No such user.");

    const patch: {
      handle?: string;
      role?: "user" | "admin";
      tier?: "free";
      createdAt?: number;
    } = {};

    if (!user.handle) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = randomHandle();
        const taken = await ctx.db
          .query("users")
          .withIndex("by_handle", (q) => q.eq("handle", candidate))
          .take(1);
        if (taken.length === 0) {
          patch.handle = candidate;
          break;
        }
      }
      patch.handle ??= `player-${userId.slice(-6)}`;
    }
    if (!user.role) {
      // Backfilled admin comes only from a password account's email, the way
      // sign-up assigns it. Other providers set the role at creation: Google
      // (#112) grants admin only for an email Google is authoritative for, so
      // a Google account registered on an admin address cannot get it here.
      const password = await ctx.db
        .query("authAccounts")
        .withIndex("userIdAndProvider", (q) => q.eq("userId", userId).eq("provider", "password"))
        .first();
      patch.role = password !== null && isAdminEmail(user.email) ? "admin" : "user";
    }
    if (!user.tier) patch.tier = "free";
    if (!user.createdAt) patch.createdAt = user._creationTime;

    if (Object.keys(patch).length > 0) await ctx.db.patch(userId, patch);
    return { ok: true };
  },
});

export function normalizeDisplayName(value: string): string {
  const name = Array.from(value.normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/gu, " ").trim()).slice(0, 40).join("").trim();
  if (!name) throw new ConvexError("Display name cannot be empty.");
  // Handles identify accounts. Reserve their namespace, including fullwidth
  // forms after normalization and names prefixed by @.
  if (/^@?player-(?:[abcdefghjkmnpqrstuvwxyz23456789]{4}|[a-z0-9]{6})$/iu.test(name)) {
    throw new ConvexError("Display name cannot look like an account handle.");
  }
  return name;
}

/** Rename yourself. */
export const setDisplayName = mutation({
  args: { displayName: v.string() },
  returns: v.object({ ok: v.boolean() }),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const name = normalizeDisplayName(args.displayName);
    await rateLimiter.limit(ctx, "displayName", { key: userId, throws: true });
    await ctx.db.patch(userId, { displayName: name });
    return { ok: true };
  },
});

/**
 * Imports capped guest counts at signup (#59), retaining STARTING_ELO.
 * The imported category records counts with no trusted category breakdown.
 * Only when the user has neither stats nor events — i.e. the account is brand
 * new. An existing account (stats or events present) keeps its server history:
 * local totals are ignored and nothing is overwritten, so logging into an
 * existing account from a device with guest progress leaves that account
 * untouched. Idempotent.
 *
 * Edge case: stats doc missing but events present (pre-rollup accounts). The
 * rollup is rebuilt by folding the account's own events — still never from
 * local — so the existing history stays visible.
 */
export const claimProgress = mutation({
  args: {
    rating: v.number(),
    answered: v.number(),
    correct: v.number(),
  },
  returns: v.object({ seeded: v.boolean() }),
  handler: async (ctx, args) => {
    const user = await requireUserDoc(ctx);
    const userId = user._id;
    const since = historyStart(user);

    const existingStats = await ctx.db
      .query("userStats")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(1);
    if (existingStats.length > 0) return { seeded: false };

    const hasEvents = (await userEvents(ctx, userId, since).take(1)).length > 0;
    if (hasEvents) {
      await rebuildMissingStats(ctx, userId, since);
      return { seeded: false };
    }

    // Preserve bounded guest totals, but never import a client-chosen rating.
    const answered = Number.isFinite(args.answered)
      ? Math.min(1000, Math.max(0, Math.floor(args.answered))) : 0;
    const correct = Number.isFinite(args.correct)
      ? Math.min(answered, Math.max(0, Math.floor(args.correct))) : 0;
    const rating = STARTING_ELO;
    if (answered === 0) return { seeded: false };

    await ctx.db.insert("userStats", {
      userId,
      rating,
      answered,
      correct,
      streak: 0,
      bestStreak: 0,
      byCategory: [{ category: "imported", answered, correct }],
      seeded: true,
      serverAnswered: 0,
      updatedAt: Date.now(),
    });
    return { seeded: true };
  },
});

/**
 * Wipes the caller's play history: all answer events and their rollup. The
 * account, handle, and role survive — only the points/history go. This is the
 * "start over" button and is irreversible by design.
 *
 * Bounded (#65): the rollup and the first `RESET_BATCH` events go now; a
 * longer history is stamped with `progressResetAt` and deleted by
 * `continueReset` in fresh transactions. Every history read already skips
 * the stamped events, so the reset is complete for the player when this
 * returns. `events` counts this call's batch; `done` is false while the
 * continuation runs, and `resetStatus` reports when it has finished.
 */
export const resetProgress = mutation({
  args: {},
  returns: v.object({ events: v.number(), stats: v.number(), done: v.boolean() }),
  handler: async (ctx) => {
    const user = await requireUserDoc(ctx);
    const userId = user._id;
    const resetAt = Date.now();

    let stats = 0;
    const statRows = await ctx.db
      .query("userStats")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(10);
    for (const doc of statRows) {
      await ctx.db.delete(doc._id);
      stats++;
    }
    // The progress rollup and histogram slot go with the stats (#108).
    await removeRollups(ctx, userId);

    // A reset while an earlier one is still cleaning up moves the stamp
    // forward and starts a second chain beside the first. That is safe: each
    // batch re-reads the current stamp, deletes from the start of its range
    // (so no cursor goes stale) and only events at or before it, and the
    // chain that finds the range empty clears the stamp; the other then
    // finds no stamp and stops. Repeating a batch deletes nothing twice.
    const { deleted, done } = await deleteResetBatch(ctx, userId, resetAt);
    if (!done) {
      await ctx.db.patch(userId, { progressResetAt: resetAt });
      await scheduleResetBatch(ctx, userId);
    } else if (user.progressResetAt !== undefined) {
      // An earlier reset's chain is still running; its range is inside this one.
      await ctx.db.patch(userId, { progressResetAt: undefined });
    }
    return { events: deleted, stats, done };
  },
});

/** One batch of a pending reset, then the next, until the stamped range is empty. */
export const continueReset = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    // Account deletion removes every event anyway, with its own batches.
    if (!user || user.deletionStartedAt !== undefined) return null;
    const resetAt = user.progressResetAt;
    if (resetAt === undefined) return null;
    const { done } = await deleteResetBatch(ctx, userId, resetAt);
    if (done) await ctx.db.patch(userId, { progressResetAt: undefined });
    else await scheduleResetBatch(ctx, userId);
    return null;
  },
});

/** Whether the caller's last reset is still deleting old events. Guests: false. */
export const resetStatus = query({
  args: {},
  returns: v.object({ pending: v.boolean() }),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    const user = userId ? await ctx.db.get(userId) : null;
    return { pending: historyStart(user) !== undefined };
  },
});

/** Recent means a new authenticated session, never a refreshed access token. */
export const deleteAccount = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await requireAuthUserId(ctx);
    const user = await ctx.db.get(userId);
    if (!user) return null;
    // Resume a stalled chain without requiring a fresh session for a deletion
    // this identity already authorized. Batches are safe to repeat.
    if (user.deletionStartedAt !== undefined) {
      await beginUserDeletion(ctx, userId);
      return null;
    }
    const sessionId = await currentSessionId(ctx);
    const session = sessionId ? await ctx.db.get(sessionId) : null;
    if (!session || session.userId !== userId ||
        session.expirationTime <= Date.now() ||
        Date.now() - session._creationTime > 5 * 60 * 1000) {
      throw new ConvexError("Sign out and sign in again, then delete within five minutes.");
    }
    await beginUserDeletion(ctx, userId);
    return null;
  },
});

export const continueDeletion = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await deleteUserBatch(ctx, userId);
    return null;
  },
});
