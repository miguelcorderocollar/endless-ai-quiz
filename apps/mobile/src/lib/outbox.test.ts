import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordedAll, replyOf } from "@shared/lib/answers/batchFixtures";

/**
 * The native outbox (#18 closing #17's half on Android). The rules under test
 * are not native rules — they live in the shared core and the web suite covers
 * them. What is native, and what this file exists for, is the AsyncStorage
 * half: the async hydrate, the write-through mirror, and the removal
 * re-reading that mirror after the drain's awaits.
 *
 * AsyncStorage is a native module, so it is stubbed with the same Map the web
 * suite uses for localStorage. A "relaunch" is then a fresh module import
 * against the same Map.
 */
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
  },
}));

async function load() {
  vi.resetModules();
  const module = await import("./outbox");
  await module.hydrateOutbox();
  return module;
}

function event(partial: Record<string, unknown> = {}) {
  return {
    eventId: `evt-${Math.random().toString(36).slice(2)}`,
    questionId: "con-9001",
    picked: "Machine learning",
    account: "atlas",
    at: Date.now(),
    ...partial,
  };
}

beforeEach(() => {
  store.clear();
});

describe("hydrateOutbox", () => {
  it("reads a queue written by a previous launch", async () => {
    store.set(
      "endless-ai:answer-outbox:v1",
      JSON.stringify([event({ eventId: "e1", at: 1 })]),
    );
    const { getOutboxSnapshot } = await load();
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["e1"]);
  });

  it("survives an unparseable queue instead of wedging the quiz", async () => {
    store.set("endless-ai:answer-outbox:v1", "{not json");
    const { getOutboxSnapshot, enqueueAnswer } = await load();
    expect(getOutboxSnapshot().pending).toEqual([]);
    enqueueAnswer(event({ eventId: "e1" }));
    expect(getOutboxSnapshot().pending).toHaveLength(1);
  });

  it("notifies subscribers so a mounted masthead leaves its loading state", async () => {
    store.set(
      "endless-ai:answer-outbox:v1",
      JSON.stringify([event({ eventId: "e1" })]),
    );
    vi.resetModules();
    const { getOutboxSnapshot, hydrateOutbox, subscribeOutbox } =
      await import("./outbox");
    expect(getOutboxSnapshot().pending).toEqual([]);
    let calls = 0;
    const off = subscribeOutbox(() => {
      calls += 1;
    });
    await hydrateOutbox();
    off();
    expect(calls).toBe(1);
    expect(getOutboxSnapshot().pending).toHaveLength(1);
  });
});

describe("hydrateOutbox race", () => {
  it("keeps an answer enqueued before hydration and the queue already on disk", async () => {
    store.set("endless-ai:answer-outbox:v1", JSON.stringify([event({ eventId: "old", at: 1 })]));
    vi.resetModules();
    const { enqueueAnswer, hydrateOutbox, getOutboxSnapshot } = await import("./outbox");
    const hydrating = hydrateOutbox();
    enqueueAnswer(event({ eventId: "new", at: 2 }));
    await hydrating;
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["old", "new"]);
    expect(JSON.parse(store.get("endless-ai:answer-outbox:v1") ?? "[]")).toHaveLength(2);
  });
});

describe("hydrateOutbox dedup and clear", () => {
  it("does not queue an event twice when the stored queue already holds it", async () => {
    store.set("endless-ai:answer-outbox:v1", JSON.stringify([event({ eventId: "same", at: 1 })]));
    vi.resetModules();
    const { enqueueAnswer, hydrateOutbox, getOutboxSnapshot } = await import("./outbox");
    const hydrating = hydrateOutbox();
    enqueueAnswer(event({ eventId: "same", at: 1 }));
    await hydrating;
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["same"]);
  });

  it("a clear before hydration is not undone by the stored queue", async () => {
    store.set("endless-ai:answer-outbox:v1", JSON.stringify([event({ eventId: "old", at: 1 })]));
    vi.resetModules();
    const { clearOutbox, hydrateOutbox, getOutboxSnapshot } = await import("./outbox");
    const hydrating = hydrateOutbox();
    clearOutbox();
    await hydrating;
    expect(getOutboxSnapshot().pending).toEqual([]);
  });
});

describe("drainOutbox on AsyncStorage", () => {
  it("sends in record order, stops at the first transient failure and parks the rest", async () => {
    const { drainOutbox, enqueueAnswer, getOutboxSnapshot } = await load();
    enqueueAnswer(event({ eventId: "e1", at: 1 }));
    enqueueAnswer(event({ eventId: "e2", at: 2 }));
    enqueueAnswer(event({ eventId: "e3", at: 3 }));

    const sent: string[] = [];
    const result = await drainOutbox(async (items) => {
      if (items.some((i) => i.eventId === "e2")) throw new Error("offline");
      sent.push(...items.map((i) => i.eventId));
      return recordedAll(items, 1000 + sent.length * 10);
    }, "atlas", 1);

    expect(sent).toEqual(["e1"]);
    expect(result).toEqual({ sent: 1, recorded: 1, lastRating: 1010, lastServerAnswered: null, maxAt: 1 });
    // e2 and e3 survive the drain, and they are still on disk for the next try.
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual([
      "e2",
      "e3",
    ]);
    const second = await load();
    expect(second.getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual([
      "e2",
      "e3",
    ]);
  });

  it("persists removal of a permanent rejection and sends the next event", async () => {
    const { drainOutbox, enqueueAnswer, getOutboxSnapshot } = await load();
    enqueueAnswer(event({ eventId: "bad", at: 1 }));
    enqueueAnswer(event({ eventId: "ok", at: 2 }));
    const attempts: string[][] = [];
    const result = await drainOutbox(async (items) => {
      attempts.push(items.map((i) => i.eventId));
      // A new event must survive removal based on the drain snapshot.
      enqueueAnswer(event({ eventId: "new", at: 3 }));
      return replyOf(
        [
          { status: "rejected", eventId: "bad", reason: "unknown_question" },
          { status: "recorded", eventId: "ok", ratingAfter: 1010 },
        ],
        1010,
      );
    }, "atlas");
    // One call carries both; the rejected answer does not block the one behind it.
    expect(attempts).toEqual([["bad", "ok"]]);
    expect(result).toEqual({ sent: 1, recorded: 1, lastRating: 1010, lastServerAnswered: null, maxAt: 2 });
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["new"]);
    const reloaded = await load();
    expect(reloaded.getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual([
      "new",
    ]);
  });

  it("60 answers queued offline go out as 3 calls on reconnect, in order (#110, #239)", async () => {
    const { drainOutbox, enqueueAnswer, getOutboxSnapshot } = await load();
    for (let i = 1; i <= 60; i += 1) enqueueAnswer(event({ eventId: `e${i}`, at: i }));

    // Airplane mode: the first call fails, nothing leaves the queue.
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    await drainOutbox(offline, "atlas");
    expect(offline).toHaveBeenCalledTimes(1);
    expect(getOutboxSnapshot().pending).toHaveLength(60);

    // Reconnect.
    const batches: string[][] = [];
    const online = vi.fn(async (items: { eventId: string }[]) => {
      batches.push(items.map((i) => i.eventId));
      return recordedAll(items, 1000 + batches.length, batches.length * 10);
    });
    const result = await drainOutbox(online, "atlas");
    expect(batches.map((b) => b.length)).toEqual([25, 25, 10]);
    expect(batches.flat()).toEqual(Array.from({ length: 60 }, (_, i) => `e${i + 1}`));
    expect(result).toMatchObject({ sent: 60, recorded: 60, lastRating: 1003, lastServerAnswered: 30, maxAt: 60 });
    expect(getOutboxSnapshot().pending).toEqual([]);
  });

  it("a rate-limited tail stays queued in order with a deadline, and the head leaves", async () => {
    const { drainOutbox, enqueueAnswer, getOutboxSnapshot } = await load();
    for (let i = 1; i <= 5; i += 1) enqueueAnswer(event({ eventId: `e${i}`, at: i }));
    const before = Date.now();
    await drainOutbox(async (items) => replyOf(
      items.map(({ eventId }, i) => i < 2
        ? { status: "recorded", eventId, ratingAfter: 1010 }
        : { status: "rate_limited", eventId, retryAfter: 5000 }),
      1010, 2,
    ), "atlas");
    const state = getOutboxSnapshot();
    expect(state.pending.map((e) => e.eventId)).toEqual(["e3", "e4", "e5"]);
    expect(state.retryAt).toBeGreaterThanOrEqual(before + 5000);
  });

  it("leaves another account's events parked rather than forging its history", async () => {
    const { drainOutbox, enqueueAnswer, getOutboxSnapshot } = await load();
    enqueueAnswer(event({ eventId: "theirs", account: "bruno", at: 1 }));
    enqueueAnswer(event({ eventId: "ours", account: "atlas", at: 2 }));

    const sent: string[] = [];
    await drainOutbox(async (items) => {
      sent.push(...items.map((i) => i.eventId));
      return recordedAll(items, 1000);
    }, "atlas");

    expect(sent).toEqual(["ours"]);
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual([
      "theirs",
    ]);
  });

  it("keeps an answer enqueued while the drain is in flight", async () => {
    const { drainOutbox, enqueueAnswer, getOutboxSnapshot } = await load();
    enqueueAnswer(event({ eventId: "e1", at: 1 }));

    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const draining = drainOutbox(async (items) => {
      await gate;
      return recordedAll(items, 1010);
    }, "atlas");

    // The player answers again while the first send is still open.
    enqueueAnswer(event({ eventId: "e2", at: 2 }));
    release!();
    await draining;

    // Dropping from the list that was drained would have deleted e2 as well.
    expect(getOutboxSnapshot().pending.map((e) => e.eventId)).toEqual(["e2"]);
  });

  it("caps the queue and keeps the newest events", async () => {
    const { enqueueAnswer, getOutboxSnapshot } = await load();
    for (let i = 0; i < 1005; i += 1) {
      enqueueAnswer(event({ eventId: `e${i}`, at: i }));
    }
    const pending = getOutboxSnapshot().pending;
    expect(pending).toHaveLength(1000);
    expect(pending[0]?.eventId).toBe("e5");
    expect(pending.at(-1)?.eventId).toBe("e1004");
  });

  it("stops a drain overtaken by a reset instead of replaying behind it", async () => {
    const { clearOutbox, drainOutbox, enqueueAnswer, getOutboxSnapshot } =
      await load();
    enqueueAnswer(event({ eventId: "e1", at: 1 }));
    enqueueAnswer(event({ eventId: "e2", at: 2 }));

    const sent: string[] = [];
    const result = await drainOutbox(async (items) => {
      sent.push(...items.map((i) => i.eventId));
      if (items.some((i) => i.eventId === "e1")) clearOutbox();
      return recordedAll(items, 1000);
    }, "atlas", 1);

    expect(sent).toEqual(["e1"]);
    expect(result.sent).toBe(1);
    expect(getOutboxSnapshot().pending).toEqual([]);
  });
});


afterEach(() => vi.useRealTimers());

it("retries a quota-retained queue on its deadline without another answer, and cancels on cleanup", async () => {
  vi.useFakeTimers();
  const { drainOutbox, enqueueAnswer, getOutboxSnapshot, subscribeOutbox, clearOutbox } = await load();
  const { watchOutboxRetries } = await import("@shared/lib/answers/outboxCore");
  const { ConvexError } = await import("convex/values");
  enqueueAnswer(event({ eventId: "q1" }));
  enqueueAnswer(event({ eventId: "q2" }));
  const send = vi.fn()
    .mockRejectedValueOnce(new ConvexError({ kind: "RateLimited", retryAfter: 500 }))
    .mockImplementation(async (items: { eventId: string }[]) => recordedAll(items, 1010));
  const flush = () => drainOutbox(send, "atlas");
  const stop = watchOutboxRetries(subscribeOutbox, getOutboxSnapshot, flush);
  await flush();
  expect(getOutboxSnapshot().pending).toHaveLength(2);
  expect(getOutboxSnapshot().retryAt).toBe(Date.now() + 500);
  await vi.advanceTimersByTimeAsync(499);
  expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(send).toHaveBeenCalledTimes(2);
  expect(getOutboxSnapshot().pending).toHaveLength(0);
  expect(getOutboxSnapshot().retryAt).toBeUndefined();
  enqueueAnswer(event({ eventId: "cancelled" }));
  send.mockRejectedValue(new ConvexError({ kind: "RateLimited", retryAfter: 500 }));
  await flush();
  clearOutbox();
  expect(vi.getTimerCount()).toBe(0);
  enqueueAnswer(event({ eventId: "signed-out" }));
  await flush();
  const calls = send.mock.calls.length;
  stop();
  await vi.advanceTimersByTimeAsync(1000);
  expect(send).toHaveBeenCalledTimes(calls);
});

describe("drainOutbox reports the server count (#215)", () => {
  it("returns the count after the last batch, counting a dropped event as nothing", async () => {
    const { drainOutbox, enqueueAnswer } = await load();
    enqueueAnswer(event({ eventId: "a", at: 1 }));
    enqueueAnswer(event({ eventId: "bad", at: 2 }));
    enqueueAnswer(event({ eventId: "b", at: 3 }));
    const result = await drainOutbox(async () => replyOf(
      [
        { status: "recorded", eventId: "a", ratingAfter: 1011 },
        { status: "rejected", eventId: "bad", reason: "unknown_question" },
        { status: "recorded", eventId: "b", ratingAfter: 1012 },
      ],
      1012,
      12, // the server had scored 10 before this drain
    ), "atlas");
    // The device counted all three locally; the server scored two.
    expect(result).toMatchObject({ sent: 2, lastRating: 1012, lastServerAnswered: 12 });
  });
});
