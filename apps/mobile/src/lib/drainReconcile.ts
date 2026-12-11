import { canReconcile, type DrainSession, type SendAnswer } from "@shared/lib/answers/outboxCore";
import { reconcileFromDrain } from "@shared/lib/quiz/progress";

import { drainOutbox, getOutboxSnapshot, shouldReconcile } from "./outbox";
import { getProgress, updateProgress } from "./progress";

/**
 * Drains the outbox for `account`, then reconciles the local rating and
 * server count to the server's (#215), unless that would be wrong (#217):
 * the session changed while the drain ran, or answers are still queued. The
 * decision is `canReconcile` in the shared core; this only reads the session
 * and queue at the moment the drain resolves and writes progress. Both drain
 * callers (the quiz screen and `OutboxFlusher`) go through here.
 *
 * `session` is a function so it is read after the awaits, not captured.
 */
export async function drainAndReconcile(
  send: SendAnswer,
  account: string | null,
  session: () => DrainSession,
): Promise<void> {
  const { sent, lastRating, lastServerAnswered, maxAt } = await drainOutbox(send, account);
  if (sent === 0 || lastRating === null) return;
  // The watermark is consumed only by a drain that is allowed to apply.
  if (!canReconcile(account, session(), getOutboxSnapshot().pending)) return;
  if (!shouldReconcile(account, maxAt)) return;
  updateProgress(reconcileFromDrain(getProgress(), { lastRating, lastServerAnswered }));
}
