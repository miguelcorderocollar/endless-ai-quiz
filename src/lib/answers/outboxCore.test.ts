import { describe, expect, it } from "vitest";

import { ConvexError } from "convex/values";

import { recordedAll, replyOf } from "./batchFixtures";
import { SIGN_IN_REQUIRED } from "./errors";
import {
  canReconcile,
  runDrain,
  shouldFlushNow,
  SUBMIT_BATCH_MAX,
  type QueuedAnswer,
  type SendBatch,
  type SubmitItem,
} from "./outboxCore";

const ev = (eventId: string, account: string | null): QueuedAnswer => ({
  eventId,
  questionId: "con-9001",
  picked: "x",
  account,
  at: 1,
});

const same = { sameSession: true, account: "atlas" };

describe("canReconcile (#217)", () => {
  it("applies in the same session when nothing is queued", () => {
    expect(canReconcile(same, [])).toBe(true);
  });

  it("waits while an answer this account could send is still queued", () => {
    expect(canReconcile(same, [ev("e2", "atlas")])).toBe(false);
    expect(canReconcile(same, [ev("e2", null)])).toBe(false);
  });

  it("ignores events parked for another account", () => {
    expect(canReconcile(same, [ev("e2", "nova")])).toBe(true);
  });

  it("never applies once the session changed, handle or no handle", () => {
    expect(canReconcile({ sameSession: false, account: null }, [])).toBe(false);
    expect(canReconcile({ sameSession: false, account: "atlas" }, [])).toBe(false);
  });
});

describe("runDrain batches (#110)", () => {
  const queue = (n: number, account: string | null = "atlas"): QueuedAnswer[] =>
    Array.from({ length: n }, (_, i) => ({
      eventId: `e${i + 1}`,
      questionId: "con-9001",
      picked: "x",
      account,
      at: i + 1,
    }));
  const ids = (items: readonly { eventId: string }[]) => items.map((i) => i.eventId);

  /** A server that records every answer, counting up from 10 scored. */
  function recorder() {
    const calls: SubmitItem[][] = [];
    let count = 10;
    const send: SendBatch = async (items) => {
      calls.push(items);
      count += items.length;
      return recordedAll(items, 1000 + count, count);
    };
    return { calls, send };
  }

  it("flushes a full batch of 25 pending answers as one call (#239)", async () => {
    const { calls, send } = recorder();
    const result = await runDrain(queue(25), send, "atlas");
    expect(SUBMIT_BATCH_MAX).toBe(25);
    expect(calls.map((c) => c.length)).toEqual([25]);
    expect(result).toMatchObject({ sent: 25, lastRating: 1035, lastServerAnswered: 35, maxAt: 25 });
  });

  it("flushes 60 pending answers as 3 calls, in order", async () => {
    const { calls, send } = recorder();
    const result = await runDrain(queue(60), send, "atlas");
    expect(calls.map((c) => c.length)).toEqual([25, 25, 10]);
    expect(calls.flatMap(ids)).toEqual(queue(60).map((e) => e.eventId));
    expect(result).toMatchObject({ sent: 60, lastRating: 1070, lastServerAnswered: 70, maxAt: 60 });
    expect(result.settledIds.size).toBe(60);
    expect(result.retryAfter).toBeUndefined();
  });

  it("carries the record time and the pick on the wire", async () => {
    const { calls, send } = recorder();
    await runDrain([{ ...queue(1)[0]!, picked: "Paris", at: 42 }], send, "atlas");
    expect(calls[0]).toEqual([{ eventId: "e1", questionId: "con-9001", picked: "Paris", answeredAt: 42 }]);
  });

  it("takes the batch size from the caller, never past what the server accepts", async () => {
    const small = recorder();
    await runDrain(queue(9), small.send, "atlas", () => true, 4);
    expect(small.calls.map((c) => c.length)).toEqual([4, 4, 1]);

    const big = recorder();
    await runDrain(queue(60), big.send, "atlas", () => true, 1000);
    expect(big.calls.map((c) => c.length)).toEqual([SUBMIT_BATCH_MAX, SUBMIT_BATCH_MAX, 10]);

    const odd = recorder();
    await runDrain(queue(3), odd.send, "atlas", () => true, Number.NaN);
    expect(odd.calls.map((c) => c.length)).toEqual([3]);
  });

  it("a rejected answer is dropped, does not count as sent, and does not block the rest", async () => {
    const calls: string[][] = [];
    const send: SendBatch = async (items) => {
      calls.push(ids(items));
      return replyOf(
        items.map(({ eventId }) =>
          eventId === "e2"
            ? { status: "rejected", eventId, reason: "unknown_question" }
            : { status: "recorded", eventId, ratingAfter: 1010 },
        ),
        1010,
        3,
      );
    };
    const result = await runDrain(queue(27), send, "atlas");
    expect(calls).toEqual([queue(25).map((e) => e.eventId), ["e26", "e27"]]);
    expect(result.settledIds.size).toBe(27);
    expect(result.sent).toBe(26);
    expect(result.maxAt).toBe(27);
  });

  it("a batch of only rejections settles them and reports nothing to reconcile", async () => {
    const send: SendBatch = async (items) =>
      replyOf(items.map(({ eventId }) => ({ status: "rejected", eventId, reason: "unknown_question" })), 1000);
    const result = await runDrain(queue(3), send, "atlas");
    expect(result).toMatchObject({ sent: 0, lastRating: null, lastServerAnswered: null, maxAt: null });
    expect(result.settledIds.size).toBe(3);
  });

  it("a deduped replay counts as delivered", async () => {
    const send: SendBatch = async (items) =>
      replyOf(items.map(({ eventId }) => ({ status: "deduped", eventId, ratingAfter: 1020 })), 1020, 7);
    const result = await runDrain(queue(3), send, "atlas");
    expect(result).toMatchObject({ sent: 3, lastRating: 1020, lastServerAnswered: 7, maxAt: 3 });
    expect(result.settledIds.size).toBe(3);
  });

  it("a retryable failure stops the drain, keeps its whole batch, and a retry resumes there", async () => {
    const calls: string[][] = [];
    let offline = true;
    const send: SendBatch = async (items) => {
      calls.push(ids(items));
      if (offline && items[0]!.eventId === "e26") throw new Error("offline");
      return recordedAll(items, 1000, 5);
    };
    const first = await runDrain(queue(40), send, "atlas");
    expect(calls).toHaveLength(2);
    expect(first.sent).toBe(25);
    expect([...first.settledIds]).toEqual(queue(25).map((e) => e.eventId));

    offline = false;
    const rest = queue(40).filter((e) => !first.settledIds.has(e.eventId));
    const second = await runDrain(rest, send, "atlas");
    expect(calls.slice(2).map((c) => c.length)).toEqual([15]);
    expect(second.settledIds.size).toBe(15);
  });

  it("sign-in-not-ready is retryable like a transport failure", async () => {
    const send: SendBatch = async () => {
      throw new ConvexError(SIGN_IN_REQUIRED);
    };
    const result = await runDrain(queue(3), send, "atlas");
    expect(result.settledIds.size).toBe(0);
    expect(result.sent).toBe(0);
  });

  it("a rate-limited answer stays queued with everything behind it, and sets the retry deadline", async () => {
    const calls: string[][] = [];
    const send: SendBatch = async (items) => {
      calls.push(ids(items));
      return replyOf(
        items.map(({ eventId }, i) =>
          i < 4
            ? { status: "recorded", eventId, ratingAfter: 1040 }
            : { status: "rate_limited", eventId, retryAfter: 750 },
        ),
        1040,
        14,
      );
    };
    const result = await runDrain(queue(25), send, "atlas");
    // The drain stops at the limit: no second call, and the queue keeps e5 on.
    expect(calls).toHaveLength(1);
    expect([...result.settledIds]).toEqual(["e1", "e2", "e3", "e4"]);
    expect(result).toMatchObject({ sent: 4, lastRating: 1040, lastServerAnswered: 14, retryAfter: 750 });
  });

  it("a replay behind a rate-limited answer is already on the server, so it settles", async () => {
    const send: SendBatch = async (items) =>
      replyOf(
        [
          { status: "rate_limited", eventId: items[0]!.eventId, retryAfter: 500 },
          { status: "deduped", eventId: items[1]!.eventId, ratingAfter: 1010 },
        ],
        1010,
        3,
      );
    const result = await runDrain(queue(2), send, "atlas");
    expect([...result.settledIds]).toEqual(["e2"]);
    expect(result.retryAfter).toBe(500);
  });

  it("a thrown rate-limit error keeps the batch and sets the deadline", async () => {
    const send: SendBatch = async () => {
      throw new ConvexError({ kind: "RateLimited", retryAfter: 900 });
    };
    const result = await runDrain(queue(3), send, "atlas");
    expect(result.settledIds.size).toBe(0);
    expect(result.retryAfter).toBe(900);
  });

  it("an answer the reply does not mention stays queued and stops the drain", async () => {
    const calls: string[][] = [];
    const send: SendBatch = async (items) => {
      calls.push(ids(items));
      return recordedAll(items.slice(0, 2), 1010, 2);
    };
    const result = await runDrain(queue(25), send, "atlas");
    expect(calls).toHaveLength(1);
    expect([...result.settledIds]).toEqual(["e1", "e2"]);
  });

  it("matches results by id, not by position", async () => {
    const send: SendBatch = async (items) =>
      replyOf(
        [
          { status: "rejected", eventId: items[1]!.eventId, reason: "unknown_question" },
          { status: "recorded", eventId: items[0]!.eventId, ratingAfter: 1010 },
        ],
        1010,
        1,
      );
    const result = await runDrain(queue(2), send, "atlas");
    expect(result.sent).toBe(1);
    expect(result.maxAt).toBe(1);
  });

  it("an application error of the call keeps the whole batch queued and stops", async () => {
    const calls: string[][] = [];
    const send: SendBatch = async (items) => {
      calls.push(ids(items));
      throw new ConvexError("Account unavailable or being deleted.");
    };
    const result = await runDrain(queue(30), send, "atlas");
    expect(calls).toEqual([queue(25).map((e) => e.eventId)]);
    expect(result.settledIds.size).toBe(0);
    expect(result.sent).toBe(0);
  });

  it("keeps the count when a later batch reports none", async () => {
    let n = 0;
    const send: SendBatch = async (items) => {
      n += 1;
      return n === 1 ? recordedAll(items, 1010, 12) : replyOf(
        items.map(({ eventId }) => ({ status: "deduped", eventId, ratingAfter: 1010 })), 1010,
      );
    };
    const result = await runDrain(queue(30), send, "atlas");
    expect(result).toMatchObject({ sent: 30, lastRating: 1010, lastServerAnswered: 12 });
  });

  it("never sends another account's answers, and leaves them queued", async () => {
    const mixed = [...queue(3, "nova"), ...queue(2, "atlas").map((e, i) => ({ ...e, eventId: `a${i}`, at: 10 + i }))];
    const { calls, send } = (() => {
      const calls: string[][] = [];
      const send: SendBatch = async (items) => {
        calls.push(ids(items));
        return recordedAll(items, 1000, 1);
      };
      return { calls, send };
    })();
    const result = await runDrain(mixed, send, "atlas");
    expect(calls).toEqual([["a0", "a1"]]);
    expect([...result.settledIds]).toEqual(["a0", "a1"]);
  });

  it("stops between batches once shouldContinue says so", async () => {
    const { calls, send } = recorder();
    let open = true;
    const result = await runDrain(queue(30), async (items) => {
      const reply = await send(items);
      open = false;
      return reply;
    }, "atlas", () => open);
    expect(calls).toHaveLength(1);
    expect(result.sent).toBe(25);
  });
});

describe("shouldFlushNow (#110)", () => {
  const pending = (n: number, account: string | null = "atlas"): QueuedAnswer[] =>
    Array.from({ length: n }, (_, i) => ({ ...ev(`e${i}`, account), at: i }));

  it("waits for a full batch", () => {
    expect(shouldFlushNow({ pending: pending(24) }, "atlas", 0)).toBe(false);
    expect(shouldFlushNow({ pending: pending(25) }, "atlas", 0)).toBe(true);
    expect(shouldFlushNow({ pending: pending(27) }, "atlas", 0)).toBe(true);
  });

  it("counts only what this account could send", () => {
    expect(shouldFlushNow({ pending: pending(25, "nova") }, "atlas", 0)).toBe(false);
    expect(shouldFlushNow({ pending: pending(25, null) }, "atlas", 0)).toBe(true);
  });

  it("holds off until a rate-limit deadline passes", () => {
    const state = { pending: pending(25), retryAt: 1000 };
    expect(shouldFlushNow(state, "atlas", 999)).toBe(false);
    expect(shouldFlushNow(state, "atlas", 1000)).toBe(true);
  });

  it("takes the threshold from the caller", () => {
    expect(shouldFlushNow({ pending: pending(3) }, "atlas", 0, 3)).toBe(true);
  });
});
