import { canReconcile, type SendBatch } from "@shared/lib/answers/outboxCore";
import { reconcileFromDrain } from "@shared/lib/quiz/progress";

import { currentHandle, currentSession } from "./account";
import { readDoneSyncCount, writeDoneSyncCount } from "./doneSync";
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
  send: SendBatch,
  account: string | null = currentHandle(),
): Promise<void> {
  const session = currentSession();
  const { sent, recorded, lastRating, lastServerAnswered, maxAt } = await drainOutbox(send, account);
  if (sent === 0 || lastRating === null) return;
  const now = { sameSession: currentSession() === session, account: currentHandle() };
  if (!canReconcile(now, getOutboxSnapshot().pending)) return;
  // The watermark is consumed only by a drain that is allowed to apply.
  if (!shouldReconcile(now.account, maxAt)) return;
  updateProgress(reconcileFromDrain(getProgress(), { lastRating, lastServerAnswered }));
  keepDoneSyncCurrent(now.account, recorded, lastServerAnswered);
}

/**
 * This device's own answers are already in its done list, so the account's
 * done-list count (`doneSync.ts`, #239) follows them: when the server's count
 * after a drain is exactly the stored count plus the answers this drain made it
 * record, nobody else moved it, and the list still matches. Anything else (a
 * replay, which the server did not count again; another device's answers; a
 * reset) leaves the stored count where it was, so the next launch compares it
 * with the server's and reads the list.
 */
function keepDoneSyncCurrent(account: string | null, recorded: number, lastServerAnswered: number | null): void {
  if (account === null || lastServerAnswered === null || recorded === 0) return;
  const stored = readDoneSyncCount(account);
  if (stored !== undefined && lastServerAnswered === stored + recorded) writeDoneSyncCount(account, lastServerAnswered);
}
