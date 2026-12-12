import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  type MutationCtx, type QueryCtx, internalAction, internalMutation, internalQuery,
} from "./_generated/server";
import { HISTORY_CAP, historyStart, recentHistory } from "./lib/history";
import {
  DONE_IDS_MAX, RECENT_MAX, type HistogramSlot, type ScoredAnswer,
  getProgress, moveInHistogram, readHistogram, rebuildProgress, slotFor,
} from "./lib/rollups";
import { HISTOGRAM_BINS } from "../src/lib/quiz/histogram";

/**
 * Backfill of the per-user rollups (#111, phase 3 of `docs/rollups-migration.md`).
 *
 * `start` schedules `step`, which rebuilds `userProgress` (and the user's
 * histogram slot) from each user's `answerEvents`, a few users per transaction,
 * and schedules itself for the next ones until the users run out. `check` is
 * the read-only counterpart: it folds the events again, the way the old reads
 * did, and compares them with what is stored.
 *
 * Rules that make it safe to run on a live deployment:
 *
 * - **Idempotent.** A user's row is replaced by the fold of their events
 *   (`rebuildProgress`), never added to. A user processed twice, by a second
 *   `start` or by two chains at once, ends in the same state.
 * - **Safe beside live answers.** A user's events, `userStats`, `userProgress`
 *   and histogram shard are read and written in one transaction, so a
 *   concurrent `answers:submitBatch` either lands before the rebuild (its events
 *   are in the fold) or conflicts with it and retries after. An answer after a
 *   user's turn is kept current by the write path itself.
 * - **Bounded (#65).** One `.take` over `users` per step, one bounded history
 *   read per user (`HISTORY_CAP`), and a budget of events read per step: the
 *   step stops after the user that crosses it and continues from there. No
 *   paginate loop, and no step reads more than the budget plus one history.
 * - **Histogram only through `moveInHistogram`.** The counts follow the slots
 *   recorded on each progress row, so a slot is never written around it.
 *
 * Who gets a row: every user with live events (the fold), every user who is
 * eligible for the histogram (`slotFor` over the stored `userStats`, the same
 * bar as `stats:population`), and any user who already has a row (rebuilt, and
 * moved out of the histogram if no longer eligible). A user with none of those
 * gets nothing, so the table does not fill with empty rows. A user whose
 * deletion has started is skipped: the deletion removes their rollups itself.
 *
 * Legacy accounts follow the stored rows and never invent them:
 * - events but no `userStats` (they predate it): a progress row from the
 *   events, no histogram slot. They are not in `stats:population` either. Their
 *   first recorded answer folds their history into a `userStats` row with
 *   `serverAnswered` and moves them into the histogram (`submitAnswers`).
 * - `userStats` without `serverAnswered` (seeded or device-imported totals):
 *   not eligible, so no slot, exactly as `stats:population` excludes them.
 * - events whose question row is gone (purged after archiving) are left out of
 *   the fold, as `answers:myCompleted` and `myRecent` leave them out.
 * - history past `HISTORY_CAP` is folded from its newest events only, the same
 *   window the old reads saw.
 */

/** Users read per step. */
export const BACKFILL_USERS_PER_STEP = 20;
/**
 * Events plus question lookups a step may read before it stops after the
 * current user. One user adds at most `HISTORY_CAP` more, so a step stays under
 * the 32,000 documents a transaction may read.
 */
export const BACKFILL_READ_BUDGET = 6_000;

type Ctx = QueryCtx | MutationCtx;
/** Question row id to its public id (`null` once the row is gone), shared by a step's users. */
type QuestionCache = Map<Id<"questions">, string | null>;

type UserHistory = {
  /** The user's live answers, oldest first, in the shape the rollups fold. */
  answers: ScoredAnswer[];
  /** Whether the history was cut at `HISTORY_CAP`. */
  capped: boolean;
  /** Documents this load read: events plus question lookups. */
  reads: number;
  /** The old fold's done list: correct answers, first occurrence, oldest first (`answers:myCompleted`). */
  doneIds: string[];
};

/** Loads one user's live history (one bounded read) with public question ids. */
async function loadHistory(ctx: Ctx, user: Doc<"users">, cache: QuestionCache): Promise<UserHistory> {
  const events = await recentHistory(ctx, user._id, historyStart(user));
  const missing = [...new Set(events.map((e) => e.questionId))].filter((id) => !cache.has(id));
  const rows = await Promise.all(missing.map((id) => ctx.db.get(id)));
  missing.forEach((id, i) => cache.set(id, rows[i]?.questionId ?? null));

  const answers: ScoredAnswer[] = [];
  const done = new Set<string>();
  const doneIds: string[] = [];
  for (const e of events) {
    const publicId = cache.get(e.questionId);
    if (!publicId) continue;
    answers.push({
      questionId: publicId, correct: e.correct, at: e.createdAt, ratingAfter: e.ratingAfter,
      ...(e.eventId ? { eventId: e.eventId } : {}),
    });
    if (e.correct && !done.has(publicId)) { done.add(publicId); doneIds.push(publicId); }
  }
  return { answers, capped: events.length >= HISTORY_CAP, reads: events.length + missing.length, doneIds };
}

async function statsOf(ctx: Ctx, userId: Id<"users">) {
  return ctx.db.query("userStats").withIndex("by_user", (q) => q.eq("userId", userId)).take(1)
    .then((rows) => rows[0] ?? null);
}

/** What `rebuildUser` did, for the run's totals. */
type Rebuilt = { outcome: "skipped" | "rebuilt"; eligible: boolean; reads: number };

/**
 * Rebuilds one user's rollups from their events. Exported for the tests and for
 * the recalculation (WP5) that will need the same fold.
 */
export async function rebuildUser(
  ctx: MutationCtx, user: Doc<"users">, cache: QuestionCache, now: number,
): Promise<Rebuilt> {
  if (user.deletionStartedAt !== undefined) return { outcome: "skipped", eligible: false, reads: 0 };
  const history = await loadHistory(ctx, user, cache);
  const stats = await statsOf(ctx, user._id);
  const slot = stats ? slotFor(user._id, stats) : null;
  const existing = await getProgress(ctx, user._id);
  if (history.answers.length === 0 && !slot && !existing) {
    return { outcome: "skipped", eligible: false, reads: history.reads };
  }
  const progress = await rebuildProgress(ctx, user._id, history.answers, now);
  await moveInHistogram(ctx, progress, slot, now);
  return { outcome: "rebuilt", eligible: slot !== null, reads: history.reads };
}

const totalsValidator = v.object({
  steps: v.number(), users: v.number(), rebuilt: v.number(), skipped: v.number(),
  eligible: v.number(), reads: v.number(),
});
type Totals = typeof totalsValidator.type;
const noTotals = (): Totals => ({ steps: 0, users: 0, rebuilt: 0, skipped: 0, eligible: 0, reads: 0 });

/** The `users` rows after a cursor, oldest first. `_creationTime` is unique per row, so it is a stable cursor. */
const usersAfter = (ctx: Ctx, after: number | undefined, take: number) =>
  ctx.db.query("users").withIndex("by_creation_time", (q) => (after === undefined ? q : q.gt("_creationTime", after)))
    .order("asc").take(take);

/**
 * One step of the backfill: rebuild the next users, then schedule the next
 * step. `after` is the `_creationTime` of the last user done.
 *
 * - `run` ties a chain to its `start`: when the control row says another run
 *   began or a stop was asked for, the step ends without touching a user. A
 *   step called without `run` (by hand, or a test) ignores the control row.
 * - `remaining` is what is left of `start`'s `limit`, in users visited.
 * - `perStep` and `budget` default to the constants above; tests lower them.
 *
 * The chain ends when a step sees fewer users than it asked for. A step that
 * stopped early on the budget never counts as the end, even when it stopped
 * on the last user of a full page: the next step finds the page empty.
 */
export const step = internalMutation({
  args: {
    after: v.optional(v.number()),
    totals: v.optional(totalsValidator),
    run: v.optional(v.number()),
    remaining: v.optional(v.number()),
    perStep: v.optional(v.number()),
    budget: v.optional(v.number()),
  },
  returns: v.object({ done: v.boolean(), stopped: v.boolean(), totals: totalsValidator }),
  handler: async (ctx, args): Promise<{ done: boolean; stopped: boolean; totals: Totals }> => {
    const perStep = args.perStep ?? BACKFILL_USERS_PER_STEP;
    const budget = args.budget ?? BACKFILL_READ_BUDGET;
    const before = args.totals ?? noTotals();
    let control: Doc<"rollupBackfillRun"> | null = null;
    if (args.run !== undefined) {
      control = await ctx.db.query("rollupBackfillRun").first();
      if (!control || control.run !== args.run || control.stopped) {
        const why = control && control.run !== args.run ? "superseded by a newer start" : "stop requested";
        console.log(`rollups backfill: stopped (${why}) after=${args.after ?? "none"} ${JSON.stringify(before)}`);
        return { done: false, stopped: true, totals: before };
      }
    }
    const totals = { ...before, steps: before.steps + 1 };
    const take = Math.min(perStep, args.remaining ?? perStep);
    const users = await usersAfter(ctx, args.after, take);
    const cache: QuestionCache = new Map();
    const now = Date.now();
    let reads = 0;
    let last = args.after;
    let brokeEarly = false;
    for (const user of users) {
      const r = await rebuildUser(ctx, user, cache, now);
      last = user._creationTime;
      totals.users += 1;
      totals[r.outcome] += 1;
      if (r.eligible) totals.eligible += 1;
      totals.reads += r.reads;
      reads += r.reads;
      if (reads >= budget) { brokeEarly = true; break; }
    }
    const remaining = args.remaining === undefined ? undefined : args.remaining - totals.users + before.users;
    const ranOut = !brokeEarly && users.length < take;
    const limitReached = !ranOut && remaining !== undefined && remaining <= 0;
    if (ranOut || limitReached) {
      // A run over every user, started from the first, ends with the rollups
      // complete: the per-user and population reads switch to them (#64).
      const ready = ranOut && control !== null && !control.partial;
      if (ready) await ctx.db.patch(control!._id, { completedAt: Date.now(), updatedAt: Date.now() });
      console.log(`rollups backfill: ${ranOut ? "done" : "limit reached"}${ready ? ", reads switched to the rollups" : ""} after=${last ?? "none"} ${JSON.stringify(totals)}`);
    } else {
      await ctx.scheduler.runAfter(0, internal.rollupsBackfill.step, {
        after: last, totals,
        ...(args.run !== undefined ? { run: args.run } : {}),
        ...(remaining !== undefined ? { remaining } : {}),
        ...(args.perStep !== undefined ? { perStep: args.perStep } : {}),
        ...(args.budget !== undefined ? { budget: args.budget } : {}),
      });
    }
    return { done: ranOut || limitReached, stopped: false, totals };
  },
});

/**
 * Starts the backfill from the first user, or resumes after `after` (the
 * `after=` a step logged). `limit` visits only the first N users from there,
 * for a trial run before the full one. Starting supersedes any chain still
 * running: its next step sees the new run number and ends. Safe to run again
 * at any time. `npx convex run rollupsBackfill:start '{}' --deployment <name>`.
 */
export const start = internalMutation({
  args: {
    after: v.optional(v.number()),
    limit: v.optional(v.number()),
    perStep: v.optional(v.number()),
    budget: v.optional(v.number()),
  },
  returns: v.object({ run: v.number() }),
  handler: async (ctx, args) => {
    if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit > 0)) {
      throw new Error("limit must be a positive integer");
    }
    const control = await ctx.db.query("rollupBackfillRun").first();
    const run = (control?.run ?? 0) + 1;
    // Only a run over every user, from the first, may switch the reads on when it ends (#64).
    const partial = args.after !== undefined || args.limit !== undefined;
    if (control) await ctx.db.patch(control._id, { run, stopped: false, partial, updatedAt: Date.now() });
    else await ctx.db.insert("rollupBackfillRun", { run, stopped: false, partial, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.rollupsBackfill.step, {
      run,
      ...(args.after !== undefined ? { after: args.after } : {}),
      ...(args.limit !== undefined ? { remaining: args.limit } : {}),
      ...(args.perStep !== undefined ? { perStep: args.perStep } : {}),
      ...(args.budget !== undefined ? { budget: args.budget } : {}),
    });
    return { run };
  },
});

/**
 * Stops the running chain: its next step ends without rebuilding anyone. A
 * step already running finishes its users first (it is one transaction), then
 * the chain ends. Rows already built stay: they are correct. `start` clears the
 * flag and runs again. Returns whether this call set the flag (false when it
 * was already set, or no run ever started).
 */
export const stop = internalMutation({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const control = await ctx.db.query("rollupBackfillRun").first();
    if (!control || control.stopped) return false;
    await ctx.db.patch(control._id, { stopped: true, updatedAt: Date.now() });
    return true;
  },
});

/**
 * Switches the per-user and population reads between the rollups and the old
 * event reads (`convex/lib/reads.ts`, #64). A full backfill run turns them on
 * by itself when it ends; this is for turning them on after the `check` has
 * come back clean on a deployment whose rows were built another way, and, above
 * all, the way back: `setReady {"ready": false}` returns every read to the
 * events at once, with nothing to redeploy, and stops a backfill chain still
 * running so it cannot switch them on again. Returns the new state.
 * `npx convex run rollupsBackfill:setReady '{"ready":false}' --deployment <name>`
 */
export const setReady = internalMutation({
  args: { ready: v.boolean() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const control = await ctx.db.query("rollupBackfillRun").first();
    const completedAt = args.ready ? now : undefined;
    // Turning it off also stops a chain still running: its last step would
    // otherwise set `completedAt` again and undo the rollback. `start` clears `stopped`.
    if (control) await ctx.db.patch(control._id, { completedAt, ...(args.ready ? {} : { stopped: true }), updatedAt: now });
    else if (args.ready) await ctx.db.insert("rollupBackfillRun", { run: 0, stopped: false, completedAt, updatedAt: now });
    return args.ready;
  },
});

// ---------------------------------------------------------------------------
// The check: read-only, folds the events again and compares.
// ---------------------------------------------------------------------------

const mismatchValidator = v.object({ userId: v.id("users"), kind: v.string(), detail: v.string() });
type Mismatch = typeof mismatchValidator.type;

/** Mismatches a page returns in full; the rest are only counted. */
const MISMATCH_SAMPLE = 25;

const sameSlot = (a: HistogramSlot | null, b: HistogramSlot | null) =>
  a === null || b === null ? a === b : a.shard === b.shard && a.bucket === b.bucket;

const sample = (ids: readonly string[]) => ids.slice(0, 5).join(",") + (ids.length > 5 ? ",…" : "");

/**
 * Compares one user's stored rollups with the old read path, written out again
 * here and not shared with the backfill's `loadHistory`: the expected done list
 * is `answers:myCompleted`'s (one bounded history read after a pending reset's
 * bound, unique correct questions, one lookup each), so a fault in the
 * backfill's fold cannot also be in the check. Read-only.
 */
async function checkUser(ctx: Ctx, user: Doc<"users">, cache: QuestionCache) {
  const found: { kind: string; detail: string }[] = [];
  const events = await recentHistory(ctx, user._id, historyStart(user));
  const lookups = [...new Set(events.map((e) => e.questionId))].filter((id) => !cache.has(id));
  const rows = await Promise.all(lookups.map((id) => ctx.db.get(id)));
  lookups.forEach((id, i) => cache.set(id, rows[i]?.questionId ?? null));
  const publicOf = (id: Id<"questions">) => cache.get(id) ?? null;
  // `myCompleted`: the unique correct questions, in first-answer order, whose row still exists.
  const expectedDone = [...new Set(events.filter((e) => e.correct).map((e) => e.questionId))]
    .flatMap((id) => { const p = publicOf(id); return p ? [p] : []; });
  // The answers a rollup can hold: those whose question row exists.
  const live = events.filter((e) => publicOf(e.questionId) !== null);
  const capped = events.length >= HISTORY_CAP;

  const stats = await statsOf(ctx, user._id);
  const slot = stats ? slotFor(user._id, stats) : null;
  const progress = await getProgress(ctx, user._id);
  const expectRow = live.length > 0 || slot !== null;

  if (!progress) {
    if (expectRow) found.push({ kind: "no-progress", detail: `${live.length} events, eligible ${slot !== null}` });
  } else {
    // The done list: the old fold's, cut at the ceiling the writer enforces.
    const expected = expectedDone.slice(0, DONE_IDS_MAX);
    const have = new Set(progress.doneIds);
    const want = new Set(expected);
    const missing = expected.filter((id) => !have.has(id));
    // Past the history cap the incremental row legitimately keeps older ids the
    // fold no longer sees, and the order of what it kept is not the fold's.
    const extra = capped ? [] : progress.doneIds.filter((id) => !want.has(id));
    const reordered = !capped && missing.length === 0 && extra.length === 0
      && expected.some((id, i) => progress.doneIds[i] !== id);
    if (missing.length > 0 || extra.length > 0 || reordered) {
      found.push({
        kind: "done-ids",
        detail: `missing ${missing.length} [${sample(missing)}], extra ${extra.length} [${sample(extra)}]${reordered ? ", same ids in another order" : ""}`,
      });
    }
    // The newest answers, newest first.
    const recent = live.slice(-RECENT_MAX).reverse();
    const sameRecent = recent.length === progress.recent.length
      && recent.every((e, i) => {
        const r = progress.recent[i]!;
        return publicOf(e.questionId) === r.questionId && e.correct === r.correct && e.eventId === r.eventId;
      });
    if (!sameRecent && !capped) found.push({ kind: "recent", detail: `expected ${recent.length}, have ${progress.recent.length}` });
    // Each series point stands for `stride` answers, plus the pending ones: that is the answer count.
    const { stride, pending, points } = progress.ratingSeries;
    const represented = points.length * stride + pending;
    if (represented !== live.length && !capped) {
      found.push({ kind: "series", detail: `represents ${represented} answers, events ${live.length}` });
    }
  }
  const recorded = progress?.histogramSlot ?? null;
  if (!sameSlot(recorded, slot)) {
    found.push({ kind: "slot", detail: `expected ${JSON.stringify(slot)}, recorded ${JSON.stringify(recorded)}` });
  }
  return { found, reads: events.length + lookups.length, slot, hasRow: progress !== null, events: live.length };
}

const checkPageResult = v.object({
  /** `_creationTime` to continue after, or null when the users ran out. */
  next: v.union(v.number(), v.null()),
  checked: v.number(),
  rows: v.number(),
  eligible: v.number(),
  events: v.number(),
  mismatchCount: v.number(),
  mismatches: v.array(mismatchValidator),
  /** Where the eligible users belong, per bin: what the histogram must hold. */
  bins: v.array(v.number()),
});

/** One page of the check: users after `after`, until the read budget. */
export const checkPage = internalQuery({
  args: { after: v.optional(v.number()), take: v.optional(v.number()), budget: v.optional(v.number()) },
  returns: checkPageResult,
  handler: async (ctx, args): Promise<typeof checkPageResult.type> => {
    const take = args.take ?? BACKFILL_USERS_PER_STEP;
    const budget = args.budget ?? BACKFILL_READ_BUDGET;
    const users = await usersAfter(ctx, args.after, take);
    const cache: QuestionCache = new Map();
    const out = {
      checked: 0, rows: 0, eligible: 0, events: 0, mismatchCount: 0,
      mismatches: [] as Mismatch[], bins: new Array<number>(HISTOGRAM_BINS).fill(0),
    };
    let reads = 0;
    let last = args.after;
    let brokeEarly = false;
    for (const user of users) {
      last = user._creationTime;
      // Deleting users take their rollups with them; the deletion owns them.
      if (user.deletionStartedAt !== undefined) continue;
      const r = await checkUser(ctx, user, cache);
      out.checked += 1;
      out.events += r.events;
      if (r.hasRow) out.rows += 1;
      if (r.slot) { out.eligible += 1; out.bins[r.slot.bucket] = (out.bins[r.slot.bucket] ?? 0) + 1; }
      for (const m of r.found) {
        out.mismatchCount += 1;
        if (out.mismatches.length < MISMATCH_SAMPLE) out.mismatches.push({ userId: user._id, ...m });
      }
      reads += r.reads;
      if (reads >= budget) { brokeEarly = true; break; }
    }
    // The end is a page that ran out of users, never one that stopped on the budget.
    const finished = !brokeEarly && users.length < take;
    return { next: finished || last === undefined ? null : last, ...out };
  },
});

/** The stored histogram, every shard summed. */
export const histogramNow = internalQuery({
  args: {},
  returns: v.object({ buckets: v.array(v.number()), total: v.number() }),
  handler: async (ctx) => readHistogram(ctx),
});

const checkSummary = v.object({
  ok: v.boolean(),
  users: v.number(),
  usersWithRows: v.number(),
  events: v.number(),
  /** Per-user mismatches: done list, recent, series, slot, missing row. */
  mismatches: v.number(),
  samples: v.array(mismatchValidator),
  histogram: v.object({
    /** False when `limit` stopped the check early: the histogram is then not compared. */
    compared: v.boolean(),
    total: v.number(),
    eligible: v.number(),
    /** Bins whose stored count differs from the eligible users' slots: `[bin, stored, expected]`. */
    differingBins: v.array(v.array(v.number())),
  }),
});

/**
 * The read-only check, over every user or the first `limit` of them. It folds
 * each user's events again the way `answers:myCompleted` did and compares the
 * done list (exactly, cut at `DONE_IDS_MAX`), the recent answers, the series'
 * answer count and the histogram slot. Then it compares the histogram's bins
 * with where the eligible users belong, so `histogram.total` must equal
 * `histogram.eligible`. Writes nothing.
 *
 * Each page is its own transaction, so while players answer a user may be
 * counted either side of their answer: run it again when `ok` is false and the
 * deployment is busy. A real mismatch repeats.
 *
 * `npx convex run rollupsBackfill:check '{}' --deployment <name>`
 */
export const check = internalAction({
  args: { limit: v.optional(v.number()), take: v.optional(v.number()), budget: v.optional(v.number()) },
  returns: checkSummary,
  handler: async (ctx, args): Promise<typeof checkSummary.type> => {
    const sum = {
      users: 0, usersWithRows: 0, events: 0, mismatches: 0, eligible: 0,
      samples: [] as Mismatch[], bins: new Array<number>(HISTOGRAM_BINS).fill(0),
    };
    let after: number | undefined;
    let complete = true;
    for (;;) {
      const remaining = args.limit === undefined ? undefined : args.limit - sum.users;
      if (remaining !== undefined && remaining <= 0) { complete = false; break; }
      const take = Math.min(args.take ?? BACKFILL_USERS_PER_STEP, remaining ?? Infinity);
      const page: typeof checkPageResult.type = await ctx.runQuery(internal.rollupsBackfill.checkPage, {
        ...(after !== undefined ? { after } : {}), take,
        ...(args.budget !== undefined ? { budget: args.budget } : {}),
      });
      sum.users += page.checked;
      sum.usersWithRows += page.rows;
      sum.events += page.events;
      sum.mismatches += page.mismatchCount;
      sum.eligible += page.eligible;
      sum.samples.push(...page.mismatches.slice(0, Math.max(0, MISMATCH_SAMPLE - sum.samples.length)));
      page.bins.forEach((n, i) => { sum.bins[i] = (sum.bins[i] ?? 0) + n; });
      if (page.next === null) break;
      after = page.next;
    }
    const stored = await ctx.runQuery(internal.rollupsBackfill.histogramNow, {});
    const differingBins = complete
      ? sum.bins.flatMap((expected, i) => (stored.buckets[i] === expected ? [] : [[i, stored.buckets[i] ?? 0, expected]]))
      : [];
    const ok = sum.mismatches === 0 && (!complete || (differingBins.length === 0 && stored.total === sum.eligible));
    const summary = {
      ok, users: sum.users, usersWithRows: sum.usersWithRows, events: sum.events,
      mismatches: sum.mismatches, samples: sum.samples,
      histogram: { compared: complete, total: stored.total, eligible: sum.eligible, differingBins },
    };
    console.log(`rollups check: ${JSON.stringify(summary)}`);
    return summary;
  },
});
