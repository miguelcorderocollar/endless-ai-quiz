import { rateLimitData } from "./errors";

/**
 * The storage-agnostic half of the answer-event outbox (#17), shared by the
 * web app and the native app (#18).
 *
 * Why the split: the rules that make the outbox correct are not about storage.
 * They are that every send carries an `eventId` the server can dedupe on, that
 * events drain in record order, that transient failures park the rest for retry,
 * and that events tagged with another account are
 * never sent under this one. Those four are what `convex/answers.ts` relies on,
 * and reimplementing them in `apps/mobile` would have been a second place to get
 * them wrong. They live here, and the app's adapter
 * (`apps/mobile/src/lib/outbox.ts`, AsyncStorage) only decides where the list is
 * kept and when to notify. The web is guest-only and has no outbox (#116).
 *
 * Answers leave in batches (#110): `runDrain` groups the sendable queue, oldest
 * first, into chunks of `SUBMIT_BATCH_MAX` and sends each with one
 * `answers:submitBatch` call. The adapters decide only *when* to drain (see
 * `shouldFlushNow`); how a batch settles is here.
 *
 * Everything in this module is pure and synchronous except `runDrain`, which
 * awaits the transport. That is deliberate: it makes the whole thing testable
 * without a DOM, an emulator, or a WebSocket.
 */

/** Cap: hours of offline play. Bounded because a phone's storage is not free. */
export const OUTBOX_CAP = 1000;

/**
 * Most answers one `answers:submitBatch` call takes (#109), and the number the
 * outbox sends per call (#239): it is also the threshold at which the app
 * flushes on its own (`shouldFlushNow`), so a 20-answer session goes as one
 * batch on app background, reconnect or launch, or at 25 queued. Bounds the
 * transaction (one event insert and a few lookups per item) and the burst of
 * rate-limit tokens. Every per-batch cost (the rollup round trip, `userStats`,
 * the histogram) is paid once for up to this many answers; the price is that
 * the server's rating reaches the device a few answers later, and feedback is
 * local anyway. Configurable per drain, down to 1.
 */
export const SUBMIT_BATCH_MAX = 25;

export type QueuedAnswer = {
  /** Client UUID. Survives retries; the server treats it as the dedupe key. */
  eventId: string;
  questionId: string;
  picked: string;
  /** Signed-in handle at record time, or null. Attribution guard on drain. */
  account: string | null;
  /** Client clock at record time. Drain order, not server truth. */
  at: number;
};

export type OutboxState = { pending: readonly QueuedAnswer[]; retryAt?: number };

export const EMPTY_OUTBOX: OutboxState = { pending: [] };

/** One answer on the wire, as `answers:submitBatch` takes it. */
export type SubmitItem = {
  eventId: string;
  questionId: string;
  picked: string;
  /** The queue's record time; the server clamps it. */
  answeredAt: number;
};

/**
 * What the server made of one answer, matched to its item by `eventId`.
 * `recorded` and `deduped` are delivered. `rejected` can never succeed
 * (unknown or archived question, bad id) and is dropped. `rate_limited` was not
 * processed and stays queued.
 */
export type BatchItemResult =
  | {
      status: "recorded" | "deduped";
      eventId: string;
      ratingAfter: number;
    }
  | { status: "rejected"; eventId: string; reason: string }
  | { status: "rate_limited"; eventId: string; retryAfter: number };

export type BatchReply = {
  results: readonly BatchItemResult[];
  /** The account's rating after the batch: the one to reconcile to. */
  rating: number;
  /**
   * The server's answer count after the batch (#215). Omitted when nothing was
   * recorded for an account that predates the rollup; the caller keeps the
   * count it has.
   */
  serverAnswered?: number;
};

export type SendBatch = (items: SubmitItem[]) => Promise<BatchReply>;

export type DrainResult = {
  /** Answers the server holds after this drain: recorded now or deduped. */
  sent: number;
  /**
   * Of `sent`, the ones this drain made the server record. A replayed answer is
   * `deduped`, and the server's count did not move for it. Lets the app tell a
   * count that moved only by this drain's own answers from one another device
   * moved too (#239).
   */
  recorded: number;
  lastRating: number | null;
  /** The server's answer count after the last batch, for the K schedule (#215). */
  lastServerAnswered: number | null;
  maxAt: number | null;
};

/**
 * Anything that can be an id. Guessing a wrong one here is what turns a
 * half-written storage value into a silent loss, so the three identity fields
 * are required and coerced into exactly their declared types.
 */
export function sanitizeQueue(list: unknown): QueuedAnswer[] {
  if (!Array.isArray(list)) return [];
  const out: QueuedAnswer[] = [];
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as Record<string, unknown>;
    if (
      typeof e.eventId !== "string" ||
      e.eventId.length === 0 ||
      typeof e.questionId !== "string" ||
      e.questionId.length === 0 ||
      typeof e.picked !== "string" ||
      e.picked.length === 0
    ) {
      continue;
    }
    out.push({
      eventId: e.eventId,
      questionId: e.questionId,
      picked: e.picked,
      account:
        typeof e.account === "string" && e.account.length > 0 ? e.account : null,
      at: typeof e.at === "number" ? e.at : 0,
    });
  }
  // Chronological drain. Entries without a clock sort first; they predate any
  // clocked ones only by being unreadable, so this loses nothing.
  out.sort((a, b) => a.at - b.at);
  return out.slice(-OUTBOX_CAP);
}

/** Appends one event, dropping the oldest past the cap. */
export function appendQueued(
  pending: readonly QueuedAnswer[],
  event: QueuedAnswer,
): QueuedAnswer[] {
  return [...pending, event].slice(-OUTBOX_CAP);
}

/**
 * The events this account is allowed to send, in record order. Events tagged
 * with another account are skipped, never sent: signing out with pending events
 * parks them until that account signs back in, instead of forging another
 * player's history. Events with no tag (`account: null`, recorded before any
 * handle was known) are always sendable — stranding them would be silent
 * permanent loss, and the server attributes by auth identity regardless, so
 * there is no forgery in sending them under whoever is signed in.
 */
export function sendableEvents(
  pending: readonly QueuedAnswer[],
  account: string | null,
): QueuedAnswer[] {
  return pending.filter(
    (event) => event.account === null || event.account === account,
  );
}

export function withoutSent(
  pending: readonly QueuedAnswer[],
  sent: ReadonlySet<string>,
): QueuedAnswer[] {
  return pending.filter((event) => !sent.has(event.eventId));
}

/**
 * Sends the queue in batches, oldest first, `batchSize` answers a call.
 *
 * What settles an answer (the caller removes `settledIds` and persists):
 * - `recorded` and `deduped` are delivered, and count in `sent`;
 * - `rejected` is dropped, never retried (#57), and does not block the rest;
 * - `rate_limited` stays queued with everything after it, and the drain stops
 *   with `retryAfter` set. A replay (`deduped`) behind a limited item is
 *   already on the server, so it settles; ordering of new answers is kept
 *   because nothing new is sent past the limit;
 * - an answer the reply does not mention stays queued and stops the drain.
 *
 * A call that fails stops the drain and leaves its whole batch queued: a
 * transport error, auth that is not ready, or a rate-limit error. Any other
 * application error of a multi-answer batch makes the drain send the rest one
 * answer at a time, so a poison answer is dropped alone instead of taking its
 * neighbours with it.
 *
 * `shouldContinue` is checked before every send. A progress reset wipes the
 * queue while a drain is in flight; without this, the drain keeps sending what
 * it snapshotted and re-creates server-side the history that was just deleted.
 * The check cannot unsend what is already on the wire, but it bounds the
 * damage to the batch in flight instead of replaying the whole snapshot behind
 * a wipe.
 *
 * `lastRating`, `lastServerAnswered` and `maxAt` exist so the caller can reconcile the local Elo to
 * truth (see `shouldReconcile` — concurrent drains resolve in any order).
 */
export async function runDrain(
  pending: readonly QueuedAnswer[],
  send: SendBatch,
  account: string | null,
  shouldContinue: () => boolean = () => true,
  batchSize: number = SUBMIT_BATCH_MAX,
): Promise<DrainResult & { settledIds: Set<string>; retryAfter?: number }> {
  const settledIds = new Set<string>();
  let retryAfter: number | undefined;
  let sent = 0;
  let recorded = 0;
  let lastRating: number | null = null;
  let lastServerAnswered: number | null = null;
  let maxAt: number | null = null;
  const sendable = sendableEvents(pending, account);
  const step = clampBatchSize(batchSize);
  let next = 0;
  while (next < sendable.length) {
    if (!shouldContinue()) break;
    const chunk = sendable.slice(next, next + step);
    let reply: BatchReply;
    try {
      reply = await send(
        chunk.map((event) => ({
          eventId: event.eventId,
          questionId: event.questionId,
          picked: event.picked,
          answeredAt: event.at,
        })),
      );
    } catch (error) {
      // Any failure of the call itself parks its whole batch: a transport
      // error, auth that is not ready (`requireUser`'s "Sign in required."), a
      // rate-limit error, or an account the server cannot use right now. None
      // says anything about one answer, because `submitBatch` reports the
      // per-answer problems (unknown question, bad id) as results, so
      // dropping the batch would lose valid offline answers.
      const limit = rateLimitData(error);
      if (limit) retryAfter = limit.retryAfter;
      break;
    }
    const byId = new Map(reply.results.map((result) => [result.eventId, result]));
    let delivered = 0;
    let stalled = false;
    for (const event of chunk) {
      const result = byId.get(event.eventId);
      if (result === undefined) {
        stalled = true;
      } else if (result.status === "rate_limited") {
        stalled = true;
        retryAfter = Math.max(retryAfter ?? 0, result.retryAfter);
      } else {
        settledIds.add(event.eventId);
        if (result.status !== "rejected") {
          delivered += 1;
          if (result.status === "recorded") recorded += 1;
          maxAt = maxAt === null ? event.at : Math.max(maxAt, event.at);
        }
      }
    }
    if (delivered > 0) {
      sent += delivered;
      lastRating = reply.rating;
      lastServerAnswered = reply.serverAnswered ?? lastServerAnswered;
    }
    if (stalled) break;
    next += chunk.length;
  }
  return { sent, recorded, lastRating, lastServerAnswered, maxAt, settledIds, ...(retryAfter === undefined ? {} : { retryAfter }) };
}

function clampBatchSize(size: number): number {
  return Number.isFinite(size)
    ? Math.min(SUBMIT_BATCH_MAX, Math.max(1, Math.floor(size)))
    : SUBMIT_BATCH_MAX;
}

/**
 * Whether answering should flush the queue now: a full batch is waiting and
 * no rate-limit deadline is pending. Anything less waits for the app to go to
 * the background, a reconnect or a launch, which flush regardless. The
 * adapter adds its own "a drain is already in flight" check.
 */
export function shouldFlushNow(
  state: OutboxState,
  account: string | null,
  now: number,
  threshold: number = SUBMIT_BATCH_MAX,
): boolean {
  if (state.retryAt !== undefined && state.retryAt > now) return false;
  return sendableEvents(state.pending, account).length >= clampBatchSize(threshold);
}

/**
 * Guards the Elo reconcile against overlapping drains. Two drains in flight
 * resolve in arbitrary order; without this, an older drain resolving last
 * regresses the local rating and nothing re-triggers to repair it. The
 * newest-sent event wins; ties (`>=`) reconcile, last-writer-wins within a
 * millisecond, which is below the resolution anything here can order by.
 *
 * Keyed by account, not global: after a sign-out and a sign-in as somebody
 * else, the new account's first drain carries an older `maxAt` than the
 * previous account's last one, and a single global watermark would suppress
 * exactly the reconcile that brings the new account's rating up to date. One
 * process, one map; an account that never drains leaves no entry.
 */
const reconciledAt = new Map<string | null, number>();

export function shouldReconcile(
  account: string | null,
  at: number | null,
): boolean {
  if (at === null) return false;
  const known = reconciledAt.get(account) ?? -1;
  if (at < known) return false;
  reconciledAt.set(account, at);
  return true;
}

/**
 * What the app knows when a drain resolves: whether it is still the session
 * the drain started in (`sameSession`; the app bumps a counter on sign-out and
 * sign-in, so out-and-back-in is a different session) and the handle that
 * session has now, which can have been learned after the drain began.
 */
export type DrainSession = { sameSession: boolean; account: string | null };

/**
 * Whether a finished drain may write the server's rating and count onto the
 * local progress (#217). Two conditions, both about the moment the drain
 * resolves, not the moment it started:
 *
 * - **Same session.** A drain that outlived a sign-out, or a sign-out and
 *   sign-in, carries the previous session's numbers; they must not reach the
 *   guest or the next account. A handle cannot tell sessions apart (two
 *   sessions can both have none yet), so the app compares a session counter.
 * - **Nothing left to send.** The server's `ratingAfter` and answer count leave
 *   out every answer that is still queued, among them the ones made after the
 *   drain began. Applying them would undo those answers' optimistic move and
 *   score the next one with a stale K. While any event this session could send
 *   is queued, the local numbers stay as they are; the drain that sends the
 *   last of them reports the exact totals. `pending` is read after the drain
 *   removed what it settled.
 */
export function canReconcile(
  session: DrainSession,
  pending: readonly QueuedAnswer[],
): boolean {
  return (
    session.sameSession &&
    sendableEvents(pending, session.account).length === 0
  );
}

/**
 * Forgets every watermark. Called from the outbox-clear path after a progress
 * reset is confirmed: a drain that was in flight across the wipe resolves with
 * a pre-reset `maxAt`, and without this the tie-or-newer check passes and the
 * stale rating overwrites the fresh 1000. Clearing the whole map is correct
 * because a reset means no drain's result is still meaningful.
 */
export function resetReconcile(): void {
  reconciledAt.clear();
}

/** Subscribe once per mounted/authenticated flusher; cancel timers on cleanup. */
export function watchOutboxRetries(
  subscribe: (listener: () => void) => () => void,
  snapshot: () => OutboxState,
  drain: () => Promise<unknown>,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    const { retryAt } = snapshot();
    if (retryAt !== undefined) {
      timer = setTimeout(() => { void drain(); }, Math.max(1, retryAt - Date.now()));
    }
  };
  const unsubscribe = subscribe(schedule);
  schedule();
  return () => { unsubscribe(); clearTimeout(timer); };
}
