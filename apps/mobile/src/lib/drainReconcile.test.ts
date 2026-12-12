import { beforeEach, describe, expect, it, vi } from "vitest";

// AsyncStorage is a native module: a Map stands in, as in outbox.test.ts.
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

import { recordedAll } from "@shared/lib/answers/batchFixtures";

const ev = (eventId: string, at: number, account: string | null = "atlas") => ({
  eventId,
  questionId: "con-9001",
  picked: "x",
  account,
  at,
});

async function load() {
  vi.resetModules();
  const outbox = await import("./outbox");
  const progress = await import("./progress");
  const drain = await import("./drainReconcile");
  const account = await import("./account");
  await outbox.hydrateOutbox();
  const cache = await import("./profileCache");
  cache.writeProfileCache({ handle: "atlas", displayName: null, role: "user", isAnonymous: false });
  return { outbox, progress, drain, account };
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

describe("drainAndReconcile (#217)", () => {
  it("reconciles the rating and count when the queue is empty", async () => {
    const { outbox, progress, drain } = await load();
    progress.updateProgress({ ...progress.getProgress(), rating: 1010, serverAnswered: 5 });
    outbox.enqueueAnswer(ev("e1", 1));
    await drain.drainAndReconcile(
      async (items) => recordedAll(items, 1100, 6),
      "atlas",
    );
    expect(progress.getProgress()).toMatchObject({ rating: 1100, serverAnswered: 6 });
  });

  it("an answer made during a drain keeps its rating and count move", async () => {
    const { outbox, progress, drain } = await load();
    progress.updateProgress({ ...progress.getProgress(), rating: 1000, serverAnswered: 5 });
    outbox.enqueueAnswer(ev("e1", 1));
    const held = gate();
    const first = drain.drainAndReconcile(
      async (items) => {
        await held.open;
        return recordedAll(items, 1100, 6);
      },
      "atlas",
    );
    // Mid-drain: the player answers again; the app moves rating and count
    // optimistically and queues the event.
    outbox.enqueueAnswer(ev("e2", 2));
    progress.updateProgress({ ...progress.getProgress(), rating: 1130, serverAnswered: 7 });
    held.release();
    await first;
    // The first drain's numbers leave out e2, so they must not overwrite it.
    expect(progress.getProgress()).toMatchObject({ rating: 1130, serverAnswered: 7 });
    expect(outbox.getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["e2"]);

    // The drain that sends e2 brings the exact totals.
    await drain.drainAndReconcile(
      async (items) => recordedAll(items, 1125, 7),
      "atlas",
    );
    expect(progress.getProgress()).toMatchObject({ rating: 1125, serverAnswered: 7 });
  });

  it("a drain that finishes after sign-out leaves guest progress untouched", async () => {
    const { outbox, progress, drain, account } = await load();
    progress.updateProgress({ ...progress.getProgress(), rating: 1000, serverAnswered: 5 });
    outbox.enqueueAnswer(ev("e1", 1));
    const held = gate();
    const pending = drain.drainAndReconcile(async (items) => {
      await held.open;
      return recordedAll(items, 1400, 90);
    }, "atlas");
    // Sign-out: the count and the identity are dropped (the guest is at 980).
    account.forgetProfile();
    progress.updateProgress({ ...progress.getProgress(), rating: 980 });
    held.release();
    await pending;
    expect(progress.getProgress()).toMatchObject({ rating: 980 });
    expect(progress.getProgress().serverAnswered).toBeUndefined();
  });

  it("signing out and back in mid-drain does not apply the old session's numbers", async () => {
    const { outbox, progress, drain, account } = await load();
    // Neither session has a handle yet: only the counter tells them apart.
    outbox.enqueueAnswer(ev("e1", 1, null));
    const held = gate();
    const pending = drain.drainAndReconcile(async (items) => {
      await held.open;
      return recordedAll(items, 1400, 90);
    }, null);
    account.forgetProfile();
    const offline = async () => {
      throw new Error("offline");
    };
    await account.syncOnSignIn({ mutation: offline, query: offline } as never);
    held.release();
    await pending;
    expect(progress.getProgress().rating).toBe(1000);
    expect(progress.getProgress().serverAnswered).toBeUndefined();
  });

  it("a skipped drain does not consume the watermark of the one that applies", async () => {
    const { outbox, progress, drain } = await load();
    outbox.enqueueAnswer(ev("e1", 10));
    const held = gate();
    const first = drain.drainAndReconcile(async (items) => {
      await held.open;
      return recordedAll(items, 1100, 6);
    }, "atlas");
    // Queued mid-drain with an older record time (clock skew): the first drain
    // is skipped, and must not leave a newer watermark that blocks the next.
    outbox.enqueueAnswer(ev("e2", 5));
    held.release();
    await first;
    expect(progress.getProgress().rating).toBe(1000);
    await drain.drainAndReconcile(
      async (items) => recordedAll(items, 1125, 7),
      "atlas",
    );
    expect(progress.getProgress()).toMatchObject({ rating: 1125, serverAnswered: 7 });
  });

  it("reconciles under the handle known when the drain resolves, not when it started", async () => {
    const { outbox, progress, drain, account } = await load();
    // No handle yet: the drain starts as a guest-era session would.
    account.forgetProfile();
    const cache = await import("./profileCache");
    progress.updateProgress({ ...progress.getProgress(), rating: 1000 });
    outbox.enqueueAnswer(ev("e1", 1, null));
    const held = gate();
    const pending = drain.drainAndReconcile(async (items) => {
      await held.open;
      return recordedAll(items, 1100, 6);
    }, null);
    // A first sign-in learns the handle mid-drain, and the player answers
    // again under it. That answer is sendable now, so the totals, which leave
    // it out, must not be applied. Reading the start-time handle (null) would
    // not see it as sendable and would apply them.
    cache.writeProfileCache({ handle: "atlas", displayName: null, role: "user", isAnonymous: false });
    outbox.enqueueAnswer(ev("e2", 2, "atlas"));
    held.release();
    await pending;
    expect(progress.getProgress().rating).toBe(1000);
    expect(outbox.getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["e2"]);
  });
});

describe("the done-list count follows this device's own answers (#239)", () => {
  async function loadSynced(stored: number | null) {
    const ctx = await load();
    const doneSync = await import("./doneSync");
    if (stored !== null) doneSync.writeDoneSyncCount("atlas", stored);
    return { ...ctx, doneSync };
  }

  it("advances when the server's count moved only by what this drain recorded", async () => {
    const { outbox, drain, doneSync } = await loadSynced(20);
    for (const [i, id] of ["e1", "e2", "e3"].entries()) outbox.enqueueAnswer(ev(id, i + 1));
    await drain.drainAndReconcile(async (items) => recordedAll(items, 1012, 23), "atlas");
    expect(doneSync.readDoneSyncCount("atlas")).toBe(23);
  });

  it("stays put when another device's answers moved the count too", async () => {
    const { outbox, drain, doneSync } = await loadSynced(20);
    for (const [i, id] of ["e1", "e2", "e3"].entries()) outbox.enqueueAnswer(ev(id, i + 1));
    await drain.drainAndReconcile(async (items) => recordedAll(items, 1012, 28), "atlas");
    expect(doneSync.readDoneSyncCount("atlas")).toBe(20);
  });

  it("stays put on a replay, which the server did not count again", async () => {
    const { outbox, drain, doneSync } = await loadSynced(20);
    for (const [i, id] of ["e1", "e2"].entries()) outbox.enqueueAnswer(ev(id, i + 1));
    await drain.drainAndReconcile(
      async (items) => ({
        results: items.map(({ eventId }) => ({ status: "deduped" as const, eventId, ratingAfter: 1010 })),
        rating: 1010,
        serverAnswered: 22,
      }),
      "atlas",
    );
    expect(doneSync.readDoneSyncCount("atlas")).toBe(20);
  });

  it("does not invent a count for an account whose list was never synced", async () => {
    const { outbox, drain, doneSync } = await loadSynced(null);
    outbox.enqueueAnswer(ev("e1", 1));
    await drain.drainAndReconcile(async (items) => recordedAll(items, 1010, 1), "atlas");
    expect(doneSync.readDoneSyncCount("atlas")).toBeUndefined();
  });
});
