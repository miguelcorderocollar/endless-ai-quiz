import { v } from "convex/values";

import { query } from "./_generated/server";
import { optionalUser } from "./access";
import { doneIdsOf, profileOf } from "./lib/reads";

/**
 * What a signed-in device reads about its own progress (#64): each query reads
 * the caller's one `userProgress` document, so the cost does not grow with the
 * answer history (architecture decision 6). Guests get empty results.
 *
 * Both are the current app's names for `answers:myCompleted`, `stats:history`
 * and `answers:myRecent`, which stay for installed apps.
 */

/**
 * Public ids of the questions answered correctly at least once, first answer
 * first. A new device reads it once per session and plays against it locally;
 * it is not meant to be subscribed to, because it is the biggest of the
 * documents (up to `DONE_IDS_MAX` ids).
 */
export const doneIds = query({
  args: {},
  returns: v.array(v.string()),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    return userId ? doneIdsOf(ctx, userId) : [];
  },
});

/**
 * The profile's chart series and recent attempts, from one document. `history`
 * is the rating over time, oldest first; `recent` the last answers, newest
 * first (at most 50), from which the profile derives its misses.
 */
export const profile = query({
  args: {},
  returns: v.object({
    history: v.array(v.object({ t: v.number(), r: v.number() })),
    recent: v.array(v.object({ questionId: v.string(), correct: v.boolean(), createdAt: v.number() })),
  }),
  handler: async (ctx) => {
    const userId = await optionalUser(ctx);
    return userId ? profileOf(ctx, userId, 100) : { history: [], recent: [] };
  },
});
