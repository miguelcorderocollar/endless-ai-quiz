import { describe, expect, it } from "vitest";

import { canReconcile, type QueuedAnswer } from "./outboxCore";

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
