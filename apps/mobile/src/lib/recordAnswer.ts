import { api } from "@convex/_generated/api";
import type { ConvexReactClient } from "convex/react";
import { progressAfter, type SessionState } from "@shared/lib/quiz/session";

import { currentHandle } from "./account";
import { drainAndReconcile } from "./drainReconcile";
import { enqueueAnswer, newEventId, shouldFlushOnAnswer } from "./outbox";
import { getProgress, updateProgress } from "./progress";

/** The part of the Convex client a pick needs: the batch mutation. */
export type AnswerClient = Pick<ConvexReactClient, "mutation">;

/**
 * What a pick does outside the screen (#185), moved here from the quiz screen
 * without changing a rule:
 *
 * 1. Graded on the device, instantly (invariant 5): `progressAfter` is null when
 *    the state does not take the pick (already revealed), so a double tap scores
 *    once and this returns false.
 * 2. Local progress moves. `applyAnswer` keeps a local streak with the server's rule (#68);
 *    a signed-in profile still shows the server's own.
 * 3. Signed in (`client` is not null), the server is truth for Elo and re-grades
 *    every pick (invariant 4). Every answer goes through the outbox, live ones
 *    too: a failed mutation is indistinguishable from one whose response was
 *    lost, and only the exact `eventId` dedupe tells them apart on replay. The
 *    queue is sent in batches (#110): once a full batch is waiting it is
 *    drained and the local rating and count reconciled to the server's
 *    (`drainAndReconcile`, #215 and #217). Fewer wait for the app going to the
 *    background, a reconnect or a launch (`OutboxFlusher`).
 *
 * A guest stays local-only: `client` is touched only when `isAuthenticated`, so
 * a guest makes no Convex call (#222) even if the caller holds a client. The
 * guard is here, not at the call site, so a test can pin it.
 *
 * Returns whether the pick was taken, so the caller can show the reveal. The
 * drain is not awaited: the verdict never waits on the network.
 */
export function recordAnswer({
  state,
  option,
  isAuthenticated,
  client,
  account = currentHandle(),
  now = Date.now(),
}: {
  state: SessionState;
  option: string;
  /** From `useConvexAuth`. False refuses the client: nothing is queued or sent. */
  isAuthenticated: boolean;
  /** Null when the build has no backend. */
  client: AnswerClient | null;
  /** The handle the answer is attributed to; defaults to the last known identity. */
  account?: string | null;
  now?: number;
}): boolean {
  const updated = progressAfter(state, option, getProgress(), now);
  if (updated === null) return false;
  updateProgress(updated);

  if (isAuthenticated && client) {
    enqueueAnswer({
      eventId: newEventId(),
      questionId: state.current.id,
      picked: option,
      account,
      at: now,
    });
    if (shouldFlushOnAnswer(account, now)) {
      void drainAndReconcile((items) => client.mutation(api.answers.submitBatch, { items }), account);
    }
  }
  return true;
}
