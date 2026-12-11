import { describe, expect, it } from "vitest";

import { canReconcile, type QueuedAnswer } from "./outboxCore";

const ev = (eventId: string, account: string | null): QueuedAnswer => ({
  eventId,
  questionId: "con-9001",
  picked: "x",
  account,
  at: 1,
});

const signedIn = { signedIn: true, account: "atlas" };

describe("canReconcile (#217)", () => {
  it("applies when the same account is signed in and nothing is queued", () => {
    expect(canReconcile("atlas", signedIn, [])).toBe(true);
  });

  it("waits while an answer this account could send is still queued", () => {
    expect(canReconcile("atlas", signedIn, [ev("e2", "atlas")])).toBe(false);
    expect(canReconcile("atlas", signedIn, [ev("e2", null)])).toBe(false);
  });

  it("ignores events parked for another account", () => {
    expect(canReconcile("atlas", signedIn, [ev("e2", "nova")])).toBe(true);
  });

  it("never applies after sign-out, even when both handles read null", () => {
    expect(canReconcile("atlas", { signedIn: false, account: null }, [])).toBe(false);
    expect(canReconcile(null, { signedIn: false, account: null }, [])).toBe(false);
  });

  it("never applies to a different account than the one that drained", () => {
    expect(canReconcile("atlas", { signedIn: true, account: "nova" }, [])).toBe(false);
  });
});
