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

import { grade } from "@shared/lib/quiz/core";
import { sessionReducer, start } from "@shared/lib/quiz/session";

type Args = { questionId: string; picked: string; eventId: string };
type Reply = { ratingAfter: number; serverAnswered?: number };

/** A client whose one mutation is the test's `send`, and which records its calls. */
function fakeClient(send: (args: Args) => Promise<Reply>) {
  const calls: Args[] = [];
  const mutation = vi.fn(async (_ref: unknown, args: Args) => {
    calls.push(args);
    return send(args);
  });
  return { client: { mutation } as never, mutation, calls };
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

describe("recordAnswer (#185)", () => {
  it("online: scores locally at once, sends once, then the queue is empty", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();
    const before = progress.getProgress();
    const { client, calls } = fakeClient(async () => ({ ratingAfter: 1016, serverAnswered: 1 }));

    expect(recordAnswer({ state, option: right, isAuthenticated: true, client })).toBe(true);
    // Before any await: the verdict never waits on the network.
    expect(progress.getProgress().answered).toBe(before.answered + 1);
    expect(progress.getProgress().completed).toContain(state.current.id);

    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ questionId: state.current.id, picked: right });
    expect(calls[0]!.eventId).toBeTruthy();
  });

  it("offline: keeps the optimistic progress and leaves the answer queued under its account", async () => {
    const { outbox, progress, recordAnswer, state, wrong } = await load();
    const { client, mutation } = fakeClient(async () => {
      throw new Error("offline");
    });

    expect(recordAnswer({ state, option: wrong, isAuthenticated: true, client })).toBe(true);
    await vi.waitFor(() => expect(mutation).toHaveBeenCalledTimes(1));
    await Promise.resolve();

    expect(progress.getProgress().answered).toBe(1);
    const { pending } = outbox.getOutboxSnapshot();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      questionId: state.current.id,
      picked: wrong,
      account: "atlas",
    });
  });

  it("reconcile: the server's rating and count replace the optimistic ones", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();
    progress.updateProgress({ ...progress.getProgress(), rating: 1000, serverAnswered: 5 });
    const { client } = fakeClient(async () => ({ ratingAfter: 1007, serverAnswered: 6 }));

    recordAnswer({ state, option: right, isAuthenticated: true, client });
    // Optimistic: the count moved with the answer (#215).
    expect(progress.getProgress().serverAnswered).toBe(6);
    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    await vi.waitFor(() => expect(progress.getProgress().rating).toBe(1007));
    expect(progress.getProgress().serverAnswered).toBe(6);
  });

  it("stale account: a drain that ends after sign-out leaves guest progress alone", async () => {
    const { outbox, progress, account, recordAnswer, state, right } = await load();
    progress.updateProgress({ ...progress.getProgress(), rating: 1000, serverAnswered: 5 });
    const held = gate();
    const { client, mutation } = fakeClient(async () => {
      await held.open;
      return { ratingAfter: 1400, serverAnswered: 90 };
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
    outbox.enqueueAnswer({
      eventId: "old-1",
      questionId: "con-9001",
      picked: "x",
      account: "someone-else",
      at: 1,
    });
    const { client, calls } = fakeClient(async () => ({ ratingAfter: 1010, serverAnswered: 1 }));

    recordAnswer({ state, option: right, isAuthenticated: true, client, account: "atlas" });
    await vi.waitFor(() =>
      expect(outbox.getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["old-1"]),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ questionId: state.current.id });
  });

  it("guest: scores locally and queues nothing", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();

    expect(recordAnswer({ state, option: right, isAuthenticated: false, client: null })).toBe(true);

    expect(progress.getProgress().answered).toBe(1);
    expect(outbox.getOutboxSnapshot().pending).toEqual([]);
  });

  it("guest with a client in hand: scores locally, never queues, never calls it", async () => {
    const { outbox, progress, recordAnswer, state, right } = await load();
    const { client, mutation } = fakeClient(async () => ({ ratingAfter: 1010, serverAnswered: 1 }));

    expect(recordAnswer({ state, option: right, isAuthenticated: false, client })).toBe(true);
    await Promise.resolve();

    expect(progress.getProgress().answered).toBe(1);
    expect(outbox.getOutboxSnapshot().pending).toEqual([]);
    expect(mutation).not.toHaveBeenCalled();
  });

  it("a second tap on a revealed question scores nothing and sends nothing", async () => {
    const { outbox, progress, recordAnswer, state, right, wrong } = await load();
    const { client, calls } = fakeClient(async () => ({ ratingAfter: 1010, serverAnswered: 1 }));

    recordAnswer({ state, option: right, isAuthenticated: true, client });
    const revealed = sessionReducer(state, { type: "answer", option: right });
    const once = progress.getProgress();
    expect(recordAnswer({ state: revealed, option: wrong, isAuthenticated: true, client })).toBe(false);

    await vi.waitFor(() => expect(outbox.getOutboxSnapshot().pending).toEqual([]));
    expect(progress.getProgress().answered).toBe(once.answered);
    expect(calls).toHaveLength(1);
  });
});
