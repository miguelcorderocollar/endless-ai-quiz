import { type FunctionReference, getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Question } from "@shared/lib/questions/schema";
import { applyAnswer } from "@shared/lib/quiz/core";
import { scoreAnswer } from "@shared/lib/quiz/elo";
import { EMPTY_PROGRESS as SHARED_EMPTY } from "@shared/lib/quiz/progress";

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

type Stats = {
  rating: number;
  answered: number;
  serverAnswered?: number;
  seeded?: boolean;
  correct: number;
  streak: number;
  bestStreak: number;
  byCategory: [];
};

/** A client whose calls are answered per function; a value that is an Error rejects. */
function fakeClient(handlers: Record<string, unknown>) {
  const call = async (ref: unknown) => {
    const name = getFunctionName(ref as FunctionReference<"query" | "mutation">);
    const out = handlers[name];
    if (out instanceof Error) throw out;
    return out;
  };
  return { mutation: call, query: call } as never;
}

const stats = (over: Partial<Stats> = {}): Stats => ({
  rating: 1000,
  answered: 40,
  serverAnswered: 0,
  seeded: true,
  correct: 25,
  streak: 0,
  bestStreak: 0,
  byCategory: [],
  ...over,
});

async function load() {
  vi.resetModules();
  const progress = await import("./progress");
  const account = await import("./account");
  progress.updateProgress({
    ...SHARED_EMPTY,
    rating: 1337,
    answered: 40,
    correct: 25,
    completed: ["mod-0001"],
  });
  return { progress, account };
}

const question = { id: "mod-0002", difficulty: 3 } as Question;

beforeEach(() => store.clear());

describe("syncOnSignIn (#215)", () => {
  it("adopts the server rating and count for a new account, keeps local totals", async () => {
    const { progress, account } = await load();
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": null,
        "users:claimProgress": { seeded: true },
        "answers:myStats": stats(),
      }),
    );
    const p = progress.getProgress();
    expect(p.rating).toBe(1000);
    expect(p.serverAnswered).toBe(0);
    expect(p.answered).toBe(40);
    expect(p.correct).toBe(25);
    expect(p.completed).toEqual(["mod-0001"]);
  });

  it("keeps the local rating when claimProgress fails", async () => {
    const { progress, account } = await load();
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": null,
        "users:claimProgress": new Error("offline"),
        "answers:myStats": stats(),
      }),
    );
    expect(progress.getProgress()).toMatchObject({ rating: 1337, answered: 40 });
    expect(progress.getProgress().serverAnswered).toBeUndefined();
  });

  it("takes the seeded 1000 and count 0 even when myStats fails", async () => {
    const { progress, account } = await load();
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": null,
        "users:claimProgress": { seeded: true },
        "answers:myStats": new Error("offline"),
      }),
    );
    // The server wrote rating 1000 and serverAnswered 0 in claimProgress.
    expect(progress.getProgress()).toMatchObject({ rating: 1000, serverAnswered: 0, answered: 40 });
  });

  it("clears the previous account's count before a sync that fails", async () => {
    const { progress, account } = await load();
    progress.updateProgress({ ...progress.getProgress(), serverAnswered: 77 });
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": new Error("offline"),
        "users:me": new Error("offline"),
        "users:claimProgress": new Error("offline"),
        "answers:myStats": new Error("offline"),
      }),
    );
    expect(progress.getProgress().serverAnswered).toBeUndefined();
  });

  it("a myStats read before a drain is corrected by the drain's count", async () => {
    const { progress, account } = await load();
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": null,
        "users:claimProgress": { seeded: false },
        // Read before queued answers landed: the server has since scored 3 more.
        "answers:myStats": stats({ rating: 1100, answered: 10, serverAnswered: 10, seeded: false }),
        "progress:doneIds": [],
      }),
    );
    expect(progress.getProgress().serverAnswered).toBe(10);
    const { reconcileFromDrain } = await import("@shared/lib/quiz/progress");
    const after = reconcileFromDrain(progress.getProgress(), { lastRating: 1150, lastServerAnswered: 13 });
    expect(after).toMatchObject({ rating: 1150, serverAnswered: 13 });
    // An older server sends no count: the stored one stands.
    expect(
      reconcileFromDrain(after, { lastRating: 1160, lastServerAnswered: null }).serverAnswered,
    ).toBe(13);
  });

  it("an existing account overwrites the device with the server's numbers", async () => {
    const { progress, account } = await load();
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": null,
        "users:claimProgress": { seeded: false },
        "answers:myStats": stats({ rating: 1410, answered: 12, serverAnswered: undefined, seeded: false }),
        "progress:doneIds": ["con-0001"],
      }),
    );
    expect(progress.getProgress()).toMatchObject({
      rating: 1410,
      answered: 12,
      serverAnswered: 12,
      completed: ["con-0001"],
    });
  });

  it("keeps the correct answers still queued when the server's done list replaces the device's", async () => {
    const { progress, account } = await load();
    const outbox = await import("./outbox");
    const { localBank } = await import("./localBank");
    const [right, wrong, other, unknown] = localBank();
    const answerOf = (q: typeof right) => q!.answer;
    const wrongPick = (q: typeof right) => q!.options.find((o) => o !== answerOf(q))!;
    const queue = (q: typeof right, picked: string, account: string | null, n: number) =>
      outbox.enqueueAnswer({ eventId: `e${n}`, questionId: q!.id, picked, account, at: n });
    queue(right, answerOf(right), "ada", 1); // queued and right: stays done
    queue(wrong, wrongPick(wrong), "ada", 2); // queued and wrong: not done
    queue(other, answerOf(other), "someone-else", 3); // another account's: not this one's
    outbox.enqueueAnswer({ eventId: "e4", questionId: "zzz-9999", picked: "x", account: "ada", at: 4 }); // not in the bank
    void unknown;
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": { displayName: "Ada", handle: "ada", role: "user", isAnonymous: false },
        "users:claimProgress": { seeded: false },
        "answers:myStats": stats({ seeded: false }),
        "progress:doneIds": ["con-0001"],
      }),
    );
    expect(progress.getProgress().completed.sort()).toEqual(["con-0001", right!.id].sort());
  });

  it("after sign-in, optimistic ratings equal the server's for the same answers", async () => {
    const { progress, account } = await load();
    await account.syncOnSignIn(
      fakeClient({
        "users:ensureProfile": {},
        "users:me": null,
        "users:claimProgress": { seeded: true },
        "answers:myStats": stats(),
      }),
    );
    // The server scores from its own count, from 0 and the rating it returned.
    const verdicts = [true, true, false, true, true, true, false, true];
    let server = { rating: 1000, n: 0 };
    let local = progress.getProgress();
    for (const correct of verdicts) {
      server = {
        rating: scoreAnswer(server.rating, question.difficulty, correct, server.n).rating,
        n: server.n + 1,
      };
      local = applyAnswer(local, { question, correct, now: 0 });
      expect(local.rating).toBe(server.rating);
    }
    // And the device `answered` kept counting everything, for the profile.
    expect(local.answered).toBe(48);
    expect(local.serverAnswered).toBe(8);
  });

  it("sign-out drops the server count so a guest scores with `answered`", async () => {
    const { progress, account } = await load();
    progress.updateProgress({ ...progress.getProgress(), serverAnswered: 5 });
    account.forgetProfile();
    expect(progress.getProgress().serverAnswered).toBeUndefined();
    expect(progress.getProgress().answered).toBe(40);
  });
});
