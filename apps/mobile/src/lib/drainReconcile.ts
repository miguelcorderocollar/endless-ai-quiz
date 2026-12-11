import { canReconcile, type SendAnswer } from "@shared/lib/answers/outboxCore";
import { reconcileFromDrain } from "@shared/lib/quiz/progress";

import { currentHandle, currentSession } from "./account";
import { drainOutbox, getOutboxSnapshot, shouldReconcile } from "./outbox";
import { getProgress, updateProgress } from "./progress";

/**
 * Drains the outbox, then reconciles the local rating and server count to the
 * server's (#215), unless that would be wrong (#217): the session changed while
 * the drain ran, or answers are still queued. The decision is `canReconcile`
 * in the shared core; this reads the session counter, handle and queue and
 * writes progress. Both drain callers (the quiz screen and `OutboxFlusher`) go
 * through here.
 *
 * The drain sends under the handle known when it starts; the reconcile uses the
 * handle known when it resolves, which a first sign-in can have learned since.
 */
export async function drainAndReconcile(
  send: SendAnswer,
  account: string | null = currentHandle(),
): Promise<void> {
  const session = currentSession();
  const { sent, lastRating, lastServerAnswered, maxAt } = await drainOutbox(send, account);
  if (sent === 0 || lastRating === null) return;
  const now = { sameSession: currentSession() === session, account: currentHandle() };
  if (!canReconcile(now, getOutboxSnapshot().pending)) return;
  // The watermark is consumed only by a drain that is allowed to apply.
  if (!shouldReconcile(now.account, maxAt)) return;
  updateProgress(reconcileFromDrain(getProgress(), { lastRating, lastServerAnswered }));
}
