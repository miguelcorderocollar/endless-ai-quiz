import { api } from "@convex/_generated/api";
import type { ConvexReactClient } from "convex/react";

import {
  clearProfileCache,
  readProfileCache,
  writeProfileCache,
} from "./profileCache";
import { clearStatsCaches } from "./statsCache";
import { sendableEvents } from "@shared/lib/answers/outboxCore";
import { grade } from "@shared/lib/quiz/core";
import { STARTING_ELO } from "@shared/lib/quiz/elo";
import { serverCountOf } from "@shared/lib/quiz/progress";

import type { Profile } from "./apiTypes";
import { localBank } from "./localBank";
import { getOutboxSnapshot, hydrateOutbox } from "./outbox";
import { getProgress, updateProgress } from "./progress";

/**
 * Account wiring for the native app, ported from the web's
 * `src/components/Account.tsx` and `src/app/profile/page.tsx`. The server side
 * already shipped in #2, so this is the client half: claim on sign-in, queue
 * answers while signed in, reconcile to server truth, and the two profile
 * mutations (rename, reset).
 *
 * The rule that matters, and it is the one people get wrong: **a brand-new
 * account is seeded from this device's totals (not its rating), an existing one overwrites it.**
 *
 *   - New account (no `userStats`): local answered/correct become the
 *     server's, and the rating restarts at 1000 with placement K (#120): the
 *     server never trusts a client-chosen rating. The device takes the server's.
 *   - Existing account (`seeded: false`): the server already has an Elo and a
 *     done list from other devices. Local totals are discarded and the device
 *     is reconciled to the server, otherwise signing in on a second phone would
 *     appear to wipe your history back to whatever that phone knew.
 *
 * Every step here is best-effort. If claim or reconcile fails the local rating
 * stands, because a guest who cannot reach the network must still be able to
 * play — the same reasoning the web applies.
 */

/**
 * Counts session changes: bumped on sign-out (`forgetProfile`) and on sign-in
 * (`syncOnSignIn`). A drain captures it when it starts and applies its result
 * only if it is unchanged when it resolves, which a handle cannot tell (#217).
 */
let sessionEpoch = 0;

export function currentSession(): number {
  return sessionEpoch;
}

/**
 * The server's done list plus the correct answers this account still has
 * queued. An answer given offline is on the device before the server has it, so
 * a sign-in sync that replaced the list with the server's alone would drop it
 * until the outbox drained, and a cold start in between would lose it from the
 * profile and let the question be drawn again. Queued picks are graded against
 * the bundled bank (the app plays from it); one for a question it does not hold
 * is left out.
 */
export function withPendingDone(serverIds: readonly string[], account: string | null): string[] {
  const done = new Set(serverIds);
  const bank = new Map(localBank().map((q) => [q.id, q] as const));
  for (const event of sendableEvents(getOutboxSnapshot().pending, account)) {
    const question = bank.get(event.questionId);
    if (question && grade(question, event.picked).correct) done.add(event.questionId);
  }
  return [...done];
}

/**
 * Runs once per sign-in: make sure the profile row exists, then claim or
 * reconcile. Called from `ClaimOnSignIn` in the root layout, whose latch stops
 * a re-render from seeding twice.
 */
export async function syncOnSignIn(client: ConvexReactClient): Promise<void> {
  sessionEpoch += 1;
  // The previous account's count must not score this one's answers, even if
  // this sync fails before it learns the new count (#215).
  if (getProgress().serverAnswered !== undefined) {
    const { serverAnswered: _previous, ...device } = getProgress();
    updateProgress(device);
  }
  const local = getProgress();

  try {
    await client.mutation(api.users.ensureProfile, {});
  } catch {
    // A missing profile row is not fatal; claim will reject and we keep local.
  }

  // Refresh the cached identity while we are here. The outbox tags answers
  // with the last known handle, and without this it would keep the previous
  // account's (or nobody's) until the first profile visit — an answer given
  // right after signing in as somebody else would drain under the wrong tag.
  try {
    const identity = await client.query(api.users.me, {});
    if (identity) rememberProfile(identity);
  } catch {
    /* best-effort: the stale cache stands */
  }

  try {
    const result = await client.mutation(api.users.claimProgress, {
      rating: local.rating,
      answered: local.answered,
      correct: local.correct,
    });
    if (result.seeded) {
      // The server has just written rating 1000 and `serverAnswered: 0`
      // (users:claimProgress), so take both now: a failing `myStats` below
      // must not leave the device scoring with its own `answered`.
      updateProgress({
        ...getProgress(),
        rating: STARTING_ELO,
        serverAnswered: 0,
      });
      // New account: the server keeps the device's totals but not its rating
      // (it never imports a client-chosen one), so the account starts at 1000
      // with placement K (#120). Take that rating and the server's own count
      // (0 for a seeded account), so optimistic answers use the same K as the
      // server and the number does not snap after a drain (#215).
      const stats = await client.query(api.answers.myStats, {});
      if (stats) {
        updateProgress({
          ...getProgress(),
          rating: stats.rating,
          serverAnswered: serverCountOf(stats),
        });
      }
      return;
    }

    // Existing account: the server is truth, so overwrite the device cache.
    // This is the one read of the done list per device session (#64): the
    // profile and the quiz use the cached copy, which answers keep current.
    const [stats, serverDone] = await Promise.all([
      client.query(api.answers.myStats, {}),
      client.query(api.progress.doneIds, {}),
    ]);
    await hydrateOutbox();
    const completed = withPendingDone(serverDone, currentHandle());
    if (stats) {
      updateProgress({
        ...getProgress(),
        rating: stats.rating,
        answered: stats.answered,
        serverAnswered: serverCountOf(stats),
        correct: stats.correct,
        streak: stats.streak,
        completed,
      });
    } else {
      // No stats yet but an account exists: keep the local rating, take the
      // done list, which is the one thing that must come from the server.
      updateProgress({ ...getProgress(), completed });
    }
  } catch {
    /* best-effort: local progress stands */
  }
}

/**
 * Records the identity for the masthead and for the outbox's drain attribution.
 *
 * The handle, not the display name, is the identity: names are editable and not
 * unique, so an event tagged with one could be attributed to the wrong player.
 * Display names are non-unique and editable, so they are not identity here.
 */
export function rememberProfile(profile: Profile): void {
  writeProfileCache(profile);
}

/** On sign-out, so a guest never sees the previous account's name. */
export function forgetProfile(): void {
  sessionEpoch += 1;
  // The server's count belongs to the account that just left; the device
  // goes back to scoring with its own `answered` (#215).
  const { serverAnswered, ...guest } = getProgress();
  if (serverAnswered !== undefined) updateProgress(guest);
  clearProfileCache();
  clearStatsCaches();
}

/** The handle of the last signed-in identity, for tagging a queued answer. */
export function currentHandle(): string | null {
  return readProfileCache()?.handle ?? null;
}

/** Renames yourself. Throws on an empty name; trims and caps at 40. */
export async function saveDisplayName(
  client: ConvexReactClient,
  displayName: string,
): Promise<void> {
  await client.mutation(api.users.setDisplayName, { displayName });
  const cached = readProfileCache();
  if (cached) writeProfileCache({ ...cached, displayName: displayName.trim() });
}

/**
 * Wipes the account's history. Irreversible by design — the events and the
 * rollup are deleted, so the server drops back to a fresh 1000.
 *
 * Server only. The caller resets the device cache in the same breath (leaving
 * a local rating behind would show numbers the server no longer agrees with,
 * and the next claim would resurrect them), but that write belongs to the
 * screen that owns the confirmation, not to this transport call — doing it in
 * both places double-notifies every subscriber for no reason.
 */
export async function resetProgress(client: ConvexReactClient): Promise<void> {
  await client.mutation(api.users.resetProgress, {});
}
