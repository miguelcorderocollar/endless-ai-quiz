import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { authTables } from "@convex-dev/auth/server";

/**
 * Simple model (issue #27): git (`content/questions/*.json`) is the draft
 * space, Convex holds the published set only — one doc per stable questionId.
 * No snapshots, no content versions, no per-question history.
 *
 * Auth (#2): Convex Auth owns identity. The `users` table below extends the
 * auth `users` table — every custom field stays optional because auth creates
 * rows (including legacy anonymous users) without them; `ensureProfile`
 * (`convex/users.ts`) backfills handle/role/tier/createdAt. Never take `role`
 * from client params; it is assigned server-side from ADMIN_EMAILS.
 */
const source = v.union(
  v.object({ kind: v.literal("wikipedia"), title: v.string(), label: v.string() }),
  v.object({ kind: v.literal("url"), url: v.string(), label: v.string() }),
  v.object({ kind: v.literal("none") }),
);

export const questionFields = {
  questionId: v.string(),
  text: v.string(),
  options: v.array(v.string()),
  answer: v.string(),
  category: v.string(),
  difficulty: v.number(),
  explanation: v.string(),
  source,
  tags: v.array(v.string()),
  addedAt: v.string(),
};

export const roleValidator = v.union(v.literal("user"), v.literal("admin"));
export const tierValidator = v.union(v.literal("free"), v.literal("paid"));

export default defineSchema({
  ...authTables,

  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    handle: v.optional(v.string()),
    displayName: v.optional(v.string()),
    role: v.optional(roleValidator),
    tier: v.optional(tierValidator),
    createdAt: v.optional(v.number()),
    deletionStartedAt: v.optional(v.number()),
    /**
     * Set while `resetProgress` is still deleting old events in batches (#65).
     * Every history read skips events created at or before it, so the reset is
     * instant for the player; `continueReset` clears it when the last batch is
     * gone. Optional, so existing rows need no migration.
     */
    progressResetAt: v.optional(v.number()),
  })
    .index("email", ["email"])
    .index("by_handle", ["handle"]),

  questions: defineTable({
    ...questionFields,
    status: v.union(v.literal("published"), v.literal("archived")),
    updatedAt: v.number(),
    commit: v.optional(v.string()),
  })
    .index("by_questionId", ["questionId"])
    .index("by_status", ["status"]),

  /**
   * What grading needs of a published question, and nothing else (#239): the
   * answer key, difficulty and category, the status, and the id of the
   * `questions` row an `answerEvents` row points at. About 170 B against the
   * 920 B of a whole `questions` row (text, options, explanation, source), so
   * a 20-answer session reads about 3 KB of questions instead of 18 KB.
   *
   * Derived, never authored: `questions:sync` and `questions:prune` keep it in
   * step with `questions` (`convex/lib/questionKeys.ts`), and `submitAnswers`
   * grades from it, falling back to `questions` for an id with no row here, so
   * a deployment is correct before the first publish after this table ships.
   * Additive: a new table, no existing row changes. `questions` stays the one
   * source of truth for everything a player reads.
   */
  questionKeys: defineTable({
    questionId: v.string(),
    questionDocId: v.id("questions"),
    answer: v.string(),
    category: v.string(),
    difficulty: v.number(),
    status: v.union(v.literal("published"), v.literal("archived")),
  })
    .index("by_questionId", ["questionId"])
    .index("by_status", ["status"]),

  answerEvents: defineTable({
    userId: v.id("users"),
    questionId: v.id("questions"),
    category: v.string(),
    difficulty: v.number(),
    correct: v.boolean(),
    ratingBefore: v.number(),
    ratingAfter: v.number(),
    createdAt: v.number(),
    /**
     * Client-generated UUID for answers that traveled through the offline
     * outbox (#17). A mutation that succeeded on the server but whose response
     * never reached the phone would otherwise be recorded twice on replay —
     * Elo, streaks and counts would all fork. With this, replay is an exact
     * lookup first, insert second. Optional so older clients (which keep the
     * 5s retry window below) write events the same shape as before.
     */
    eventId: v.optional(v.string()),
  })
    .index("by_user", ["userId", "createdAt"])
    .index("by_user_question", ["userId", "questionId"])
    .index("by_user_event", ["userId", "eventId"]),

  /**
   * Materialized per-user rollup (#34). The event log is write-only at scale;
   * every per-user read (rating, streak, counts, category bars) comes from
   * this one doc, updated transactionally in the `answer` mutation. Global
   * rank/percentile will use the aggregate component (#8), never event scans.
   */
  userStats: defineTable({
    userId: v.id("users"),
    rating: v.number(),
    answered: v.number(),
    correct: v.number(),
    streak: v.number(),
    bestStreak: v.number(),
    byCategory: v.array(
      v.object({
        category: v.string(),
        answered: v.number(),
        correct: v.number(),
      }),
    ),
    seeded: v.optional(v.boolean()),
    // Only answers recorded by the server qualify for population statistics.
    serverAnswered: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_rating", ["rating"])
    .index("by_serverAnswered", ["serverAnswered"]),

  /**
   * Per-user progress rollup (#108, architecture decision 6), one doc per
   * user, read by a new device (once) and the profile instead of scanning
   * `answerEvents`. Every array is bounded: `doneIds` by `DONE_IDS_MAX` (public ids,
   * not `Id<"questions">`, which would be four times larger), `points` by
   * `SERIES_MAX_POINTS` and `recent` by `RECENT_MAX` (`convex/lib/rollups.ts`).
   * A maximal doc is measured in `convex/rollups.test.ts`. A new table, so
   * existing deployments need no migration; `answers:submitBatch` writes it (#109) and #111 backfills it.
   */
  userProgress: defineTable({
    userId: v.id("users"),
    /** Public question ids answered correctly at least once, oldest first. */
    doneIds: v.array(v.string()),
    /** Downsampled rating after each answer; see `RatingSeries`. */
    ratingSeries: v.object({
      stride: v.number(),
      pending: v.number(),
      points: v.array(v.object({ at: v.number(), rating: v.number() })),
    }),
    /** The last answers, newest first. */
    recent: v.array(v.object({
      questionId: v.string(), correct: v.boolean(), at: v.number(),
      /** The outbox id, when the answer had one: a replay backstop. */
      eventId: v.optional(v.string()),
    })),
    /**
     * Where this player is counted in `ratingHistogram`; absent while not eligible.
     * The shard is where the count is kept (it can differ from `shardFor` after
     * the shard count changed); a move always leaves this one.
     */
    histogramSlot: v.optional(v.object({ shard: v.number(), bucket: v.number() })),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  /**
   * Eligible players per rating bin (#108), one doc per shard. Bins follow
   * `src/lib/quiz/histogram.ts`; a read sums every shard. Powers percentiles
   * and the web's "you'd be #X" without scanning `userStats`.
   */
  ratingHistogram: defineTable({
    shard: v.number(),
    buckets: v.array(v.number()),
    total: v.number(),
    updatedAt: v.number(),
  }).index("by_shard", ["shard"]),

  /**
   * The one control row of the rollup backfill (#111), so a run can be stopped
   * or superseded: `start` bumps `run`, a `step` of an older run ends, and
   * `stop` sets `stopped`. It also holds the switch that moves the reads onto
   * the rollups once the backfill has finished (`completedAt`, #64).
   */
  rollupBackfillRun: defineTable({
    run: v.number(),
    stopped: v.boolean(),
    /** The run covered only part of the users (`start` got `after` or `limit`). */
    partial: v.optional(v.boolean()),
    /**
     * Set when a run over every user finished (or by `setReady`): from then on
     * the per-user reads come from the rollups (#64, `convex/lib/reads.ts`).
     * Absent: they still fold the events, as before the rollups existed.
     */
    completedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }),

  /**
   * What play says about each question (#33, architecture decision 7): one doc
   * per question that has been answered, updated by `answers:submitBatch` in the
   * same transaction, once per touched question per batch. `rating` starts at
   * the authored difficulty (`authoredQuestionRating`) and moves by the inverse
   * Elo update. Aggregates only: nothing here names a player. Keyed by the
   * public `questionId`, so a pruned question leaves a harmless orphan and the
   * authored git bank stays canonical. A new table, so no migration.
   */
  questionStats: defineTable({
    questionId: v.string(),
    attempts: v.number(),
    correct: v.number(),
    rating: v.number(),
    updatedAt: v.number(),
  }).index("by_questionId", ["questionId"]),
});
