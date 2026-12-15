import {
  appendQueued,
  EMPTY_OUTBOX,
  type OutboxState,
  type QueuedAnswer,
  type DrainResult,
  type SendBatch,
  resetReconcile,
  runDrain,
  sanitizeQueue,
  shouldFlushNow,
  shouldReconcile,
  withoutSent,
} from "@shared/lib/answers/outboxCore";

import { createPersistedStore } from "./persistedStore";

/**
 * The native answer outbox: the AsyncStorage adapter over the shared core
 * (`src/lib/answers/outboxCore.ts`).
 *
 * The split is deliberate and it is the point. The rules the *server* depends
 * on — order, cap, sanitising, transient retries, per-account attribution,
 * `eventId` on every send — are in the core, imported, and the web app drains
 * through the same functions. What differs here is only the two things that
 * genuinely differ between a browser and a phone:
 *
 *   1. **Reads are async.** localStorage is synchronous, so the web adapter can
 *      hand `useSyncExternalStore` a value during render. AsyncStorage cannot,
 *      so the queue is an in-memory mirror that is *seeded once at startup* and
 *      written through on every change. Every mutation goes through `set`,
 *      which is the only place the mirror and the store can diverge, and it
 *      updates both.
 *
 *   2. **There is no cross-tab sync.** One app, one process. The web's
 *      `storage` listener has no native equivalent and needs none — a phone has
 *      one copy of this module.
 *
 * A write failure is swallowed on purpose, same as the web: the answer already
 * painted locally and the rating moved. Losing the queued copy costs a sync,
 * not the answer.
 */
const KEY = "endless-ai:answer-outbox:v1";

export { shouldReconcile, OUTBOX_CAP } from "@shared/lib/answers/outboxCore";
export type { QueuedAnswer, SendBatch } from "@shared/lib/answers/outboxCore";

/**
 * Client-generated id. Not a UUID: `crypto.randomUUID` is not in Hermes, and
 * the only requirement is that it be unique per answer and stable across a
 * retry — the server dedupes on it and this value is written to disk with the
 * event, so it survives process death.
 */
export function newEventId(): string {
  const rand = () => Math.floor(Math.random() * 0x100000000).toString(16);
  return `${Date.now().toString(16)}-${rand()}-${rand()}`;
}

/**
 * Invalidates drains that are already in flight. `clearOutbox` bumps this;
 * every drain captures the value it started under and stops before its next
 * send once they differ.
 */
let generation = 0;

/** Drains between their start and their end. Only the answer-time flush reads it. */
let draining = 0;

/**
 * Whether answering should start a drain now (#110): a full batch is queued, no
 * rate-limit deadline is pending and no drain is already sending. The last
 * check keeps a long queue from being sent twice over while its first batches
 * are still on the wire. Fewer than a batch wait for the app going to the
 * background, a reconnect or a launch (`OutboxFlusher`).
 */
export function shouldFlushOnAnswer(account: string | null, now = Date.now()): boolean {
  return draining === 0 && shouldFlushNow(store.get(), account, now);
}

/**
 * The queue's persisted store. Only `pending` goes to disk (`retryAt` is a
 * session-local backoff), as the bare array earlier builds wrote. An answer
 * enqueued before hydration finished is merged after the stored queue instead
 * of replacing it, so neither is lost.
 */
const store = createPersistedStore<OutboxState>({
  key: KEY,
  empty: EMPTY_OUTBOX,
  sanitize: (raw) => {
    const pending = sanitizeQueue(raw);
    return pending.length > 0 ? { pending } : EMPTY_OUTBOX;
  },
  serialize: (state) => [...state.pending],
  merge: (stored, current) => ({
    ...current,
    pending: current.pending.reduce(
      (all, event) => (all.some((e) => e.eventId === event.eventId) ? all : appendQueued(all, event)),
      stored.pending,
    ),
  }),
});

function set(pending: readonly QueuedAnswer[], retryAt?: number): void {
  store.set({ pending, ...(retryAt === undefined ? {} : { retryAt }) });
}

export const subscribeOutbox = store.subscribe;

/** `useSyncExternalStore` snapshot: stable, replaced only by `set`. */
export const getOutboxSnapshot = store.get;

/** Mirrors the web's server snapshot. */
export function getOutboxServerSnapshot(): OutboxState {
  return EMPTY_OUTBOX;
}

export function enqueueAnswer(event: QueuedAnswer): void {
  const { pending, retryAt } = store.get();
  set(appendQueued(pending, event), retryAt);
}

/** Seeds the mirror from disk; the root layout calls it once, next to `hydrateProgress`.
 * Until it resolves the queue reads empty, so a drain in that window sends nothing, and an
 * answer enqueued meanwhile is merged after the stored queue rather than replacing it. */
export const hydrateOutbox = store.hydrate;

/**
 * Empties the queue, on disk as well as in memory. Same contract as the web
 * adapter's: called after a progress reset is confirmed server-side, so events
 * queued between the enqueue and the wipe cannot drain afterwards and
 * resurrect the history that was just deleted.
 *
 * Bumps the drain generation and forgets the reconcile watermarks, for the
 * in-flight drain and the stale result it would otherwise apply. A clear before
 * hydration also stops the stored queue being merged back in.
 */

export function clearOutbox(): void {
  generation += 1;
  resetReconcile();
  store.clear();
}

/**
 * Sends the queue for the given account in batches and reports how many
 * answers the server holds, its rating after the last batch, and the newest
 * record time sent, so the caller can reconcile the local Elo to truth.
 */
export async function drainOutbox(
  send: SendBatch,
  account: string | null,
  batchSize?: number,
): Promise<DrainResult> {
  const gen = generation;
  const { pending: queued } = store.get();
  draining += 1;
  try {
    const { sent, recorded, lastRating, lastServerAnswered, maxAt, settledIds, retryAfter } = await runDrain(
      queued,
      send,
      account,
      () => gen === generation,
      batchSize,
    );
    if (gen === generation) {
      const now = store.get();
      const pending = withoutSent(now.pending, settledIds);
      const retryAt = retryAfter === undefined ? undefined : Date.now() + retryAfter;
      if (pending.length !== now.pending.length || now.retryAt !== retryAt) set(pending, retryAt);
    }
    return { sent, recorded, lastRating, lastServerAnswered, maxAt };
  } finally {
    draining -= 1;
  }
}
