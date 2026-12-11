import type { ConvexReactClient } from "convex/react";
import { progressAfter, type SessionState } from "@shared/lib/quiz/session";

import { currentHandle } from "./account";
import { answer as answerRef } from "./api";
import { drainAndReconcile } from "./drainReconcile";
import { enqueueAnswer, newEventId } from "./outbox";
import { getProgress, updateProgress } from "./progress";

/** The part of the Convex client a pick needs: the one mutation. */
export type AnswerClient = Pick<ConvexReactClient, "mutation">;

/**
 * What a pick does outside the screen (#185), moved here from the quiz screen
 * without changing a rule:
 *
 * 1. Graded on the device, instantly (invariant 5): `progressAfter` is null when
 *    the state does not take the pick (already revealed), so a double tap scores
 *    once and this returns false.
 * 2. Local progress moves. No local streak: the server owns it, as on the web.
 * 3. Signed in (`client` is not null), the server is truth for Elo and re-grades
 *    every pick (invariant 4). Every answer goes through the outbox, live ones
 *    too: a failed mutation is indistinguishable from one whose response was
 *    lost, and only the exact `eventId` dedupe tells them apart on replay. Then
 *    the queue is drained and the local rating and count reconciled to the
 *    server's (`drainAndReconcile`, #215 and #217).
 *
 * A guest passes `client: null` and stays local-only: the caller owns the
 * `isAuthenticated` check, so a guest makes no Convex call (#222).
 *
 * Returns whether the pick was taken, so the caller can show the reveal. The
 * drain is not awaited: the verdict never waits on the network.
 */
export function recordAnswer({
  state,
  option,
  client,
  account = currentHandle(),
  now = Date.now(),
}: {
  state: SessionState;
  option: string;
  client: AnswerClient | null;
  /** The handle the answer is attributed to; defaults to the last known identity. */
  account?: string | null;
  now?: number;
}): boolean {
  const updated = progressAfter(state, option, getProgress(), now);
  if (updated === null) return false;
  updateProgress(updated);

  if (client) {
    enqueueAnswer({
      eventId: newEventId(),
      questionId: state.current.id,
      picked: option,
      account,
      at: now,
    });
    void drainAndReconcile((args) => client.mutation(answerRef, args), account);
  }
  return true;
}
