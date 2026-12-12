import { beforeEach, describe, expect, it, vi } from "vitest";

// AsyncStorage is a native module: a Map stands in, as in drainReconcile.test.ts.
const store = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      store.delete(key);
    }),
    multiRemove: vi.fn(async (keys: string[]) => {
      for (const key of keys) store.delete(key);
    }),
  },
}));

import { DEFAULT_BATCH_SIZE, type BatchReply, type SubmitItem } from "@shared/lib/answers/outboxCore";
import { recordedAll } from "@shared/lib/answers/batchFixtures";
import { grade } from "@shared/lib/quiz/core";
import { sessionReducer, start } from "@shared/lib/quiz/session";

type Args = { items: SubmitItem[] };

/** A client whose one mutation is the test's `send`, and which records its calls. */
function fakeClient(send: (items: SubmitItem[]) => Promise<BatchReply>) {
  const calls: SubmitItem[][] = [];
  const mutation = vi.fn(async (_ref: unknown, args: Args) => {
    calls.push(args.items);
    return send(args.items);
  });
  return { client: { mutation } as never, mutation, calls };
}

/** Earlier answers already waiting, so the next pick fills a batch. */
function queueEarlier(
  outbox: { enqueueAnswer: (e: never) => void },
  n: number,
  account = "atlas",
): void {
  for (let i = 0; i < n; i += 1) {
    outbox.enqueueAnswer({
      eventId: `earlier-${i}`, questionId: "con-9001", picked: "x", account, at: i,
    } as never);
  }
}

async function load() {
  vi.resetModules();
  const outbox = await import("./outbox");
  const progress = await import("./progress");
  const account = await import("./account");
  const recordAnswer = await import("./recordAnswer");
  const bank = (await import("./localBank")).localBank();
  await outbox.hydrateOutbox();
  const cache = await import("./profileCache");
  cache.writeProfileCache({ handle: "atlas", displayName: null, role: "user", isAnonymous: false });
  const state = start(bank[0]!, 1);
  const wrong = state.current.options.find((o) => !grade(state.current, o).correct)!;
  const right = state.current.options.find((o) => grade(state.current, o).correct)!;
  return { outbox, progress, account, ...recordAnswer, state, wrong, right };
}

/** A send that resolves when the test says so, so a drain can be held open. */
function gate() {
  let release: () => void = () => {};
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { open, release };
}

beforeEach(() => {
  store.clear();
});

describe("recordAnswer (#185, #110)", () => {
  it("online: scores locally at once, and a lone answer waits for a full batch", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();
    const before = progress.getProgress();
    const { client, mutation } = fakeClient(async (items) => recordedAll(items, 1016, 1));

    expect(recordAnswer({ state, option: right, isAuthenticated: true, client })).toBe(true);
    // Before any await: the verdict never waits on the network.
    expect(progress.getProgress().answered).toBe(before.answered + 1);
    expect(progress.getProgress().completed).toContain(state.current.id);

    await Promise.resolve();
    expect(mutation).not.toHaveBeenCalled();
    expect(outbox.getOutboxSnapshot().pending).toHaveLength(1);
  });

  it("the answer that fills a batch sends it as one call, then the queue is empty", async () => {
    const { outbox, recordAnswer, state, right } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    const { client, calls } = fakeClient(async (items) => recordedAll(items, 1016, items.length));

    recordAnswer({ state, option: right, isAuthenticated: true, client });

    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(DEFAULT_BATCH_SIZE);
    expect(calls[0]!.at(-1)).toMatchObject({ questionId: state.current.id, picked: right });
    expect(calls[0]!.at(-1)!.eventId).toBeTruthy();
  });

  it("offline: keeps the optimistic progress and leaves the batch queued under its account", async () => {
    const { outbox, progress, recordAnswer, state, wrong } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    const { client, mutation } = fakeClient(async () => {
      throw new Error("offline");
    });

    expect(recordAnswer({ state, option: wrong, isAuthenticated: true, client })).toBe(true);
    await vi.waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
    await Promise.resolve();

    expect(progress.getProgress().answered).toBe(1);
    const { pending } = outbox.getOutboxSnapshot();
    expect(pending).toHaveLength(DEFAULT_BATCH_SIZE);
    expect(pending.at(-1)).toMatchObject({
      questionId: state.current.id,
      picked: wrong,
      account: "atlas",
    });
  });

  it("reconcile: the server's rating and count replace the optimistic ones", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    progress.updateProgress({ ...progress.getProgress(), rating: 1000, serverAnswered: 5 });
    const { client } = fakeClient(async (items) => recordedAll(items, 1007, 15));

    recordAnswer({ state, option: right, isAuthenticated: true, client });
    // Optimistic: the count moved with the answer (#215).
    expect(progress.getProgress().serverAnswered).toBe(6);
    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    await vi.waitFor(() => expect(progress.getProgress().rating).toBe(1007));
    expect(progress.getProgress().serverAnswered).toBe(15);
  });

  it("stale account: a drain that ends after sign-out leaves guest progress alone", async () => {
    const { outbox, progress, account, recordAnswer, state, right } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    progress.updateProgress({ ...progress.getProgress(), rating: 1000, serverAnswered: 5 });
    const held = gate();
    const { client, mutation } = fakeClient(async (items) => {
      await held.open;
      return recordedAll(items, 1400, 90);
    });

    recordAnswer({ state, option: right, isAuthenticated: true, client });
    await vi.waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
    // Sign-out mid-drain: the count and identity go, the guest keeps playing.
    account.forgetProfile();
    const guest = progress.getProgress();
    held.release();
    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    await Promise.resolve();

    expect(progress.getProgress()).toEqual(guest);
    expect(progress.getProgress().serverAnswered).toBeUndefined();
  });

  it("stale account: another account's queued answer is not sent under this handle", async () => {
    const { outbox, recordAnswer, state, right } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    outbox.enqueueAnswer({
      eventId: "old-1",
      questionId: "con-9001",
      picked: "x",
      account: "someone-else",
      at: 1,
    });
    const { client, calls } = fakeClient(async (items) => recordedAll(items, 1010, 1));

    recordAnswer({ state, option: right, isAuthenticated: true, client, account: "atlas" });
    await vi.waitFor(() =>
      expect(outbox.getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["old-1"]),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.map((i) => i.eventId)).not.toContain("old-1");
  });

  it("answers parked for another account do not fill this one's batch", async () => {
    const { outbox, recordAnswer, state, right } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE, "someone-else");
    const { client, mutation } = fakeClient(async (items) => recordedAll(items, 1010, 1));

    recordAnswer({ state, option: right, isAuthenticated: true, client, account: "atlas" });
    await Promise.resolve();

    expect(mutation).not.toHaveBeenCalled();
  });

  it("an answer made while a drain is sending does not start a second one", async () => {
    const { outbox, recordAnswer, state, right } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    const held = gate();
    const { client, mutation } = fakeClient(async (items) => {
      await held.open;
      return recordedAll(items, 1010, items.length);
    });

    recordAnswer({ state, option: right, isAuthenticated: true, client });
    await vi.waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
    // The queue is still over a batch while its call is open.
    recordAnswer({ state: start(state.current, 2), option: right, isAuthenticated: true, client, now: 3 });
    await Promise.resolve();
    expect(mutation).toHaveBeenCalledTimes(1);

    held.release();
    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toHaveLength(1));
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it("guest: scores locally and queues nothing", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();

    expect(recordAnswer({ state, option: right, isAuthenticated: false, client: null })).toBe(true);

    expect(progress.getProgress().answered).toBe(1);
    expect(outbox.getOutboxSnapshot().pending).toEqual([]);
  });

  it("guest with a client in hand: scores locally, never queues, never calls it", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();
    const { client, mutation } = fakeClient(async (items) => recordedAll(items, 1010, 1));

    expect(recordAnswer({ state, option: right, isAuthenticated: false, client })).toBe(true);
    await Promise.resolve();

    expect(progress.getProgress().answered).toBe(1);
    expect(outbox.getOutboxSnapshot().pending).toEqual([]);
    expect(mutation).not.toHaveBeenCalled();
  });

  it("a second tap on a revealed question scores nothing and sends nothing", async () => {
    const { outbox, progress, recordAnswer, state, right, wrong } = await load();
    queueEarlier(outbox, DEFAULT_BATCH_SIZE - 1);
    const { client, calls } = fakeClient(async (items) => recordedAll(items, 1010, 1));

    recordAnswer({ state, option: right, isAuthenticated: true, client });
    const revealed = sessionReducer(state, { type: "answer", option: right });
    const once = progress.getProgress();
    expect(recordAnswer({ state: revealed, option: wrong, isAuthenticated: true, client })).toBe(false);

    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    expect(progress.getProgress().answered).toBe(once.answered);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toHaveLength(DEFAULT_BATCH_SIZE);
  });
});
