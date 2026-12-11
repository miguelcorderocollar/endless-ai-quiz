import { describe, expect, it, vi } from "vitest";

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() },
}));

import { grade } from "@shared/lib/quiz/core";
import { progressAfter, sessionReducer } from "@shared/lib/quiz/session";
import { EMPTY_PROGRESS } from "@shared/lib/quiz/progress";
import { localBank } from "./localBank";
import { startRun } from "./playRun";

const bank = localBank();
const none = new Set<string>();

describe("startRun (#106)", () => {
  it("opens on a question of the bundled bank, graded locally", () => {
    const run = startRun(bank, { done: [], categories: none, rating: 1000, random: Math.random });
    expect(run.status).toBe("playing");
    if (run.status !== "playing") return;
    expect(bank).toContain(run.state.current);
    const { answer } = grade(run.state.current, "");
    expect(run.state.current.options).toContain(answer);
    expect(run.state.phase).toBe("question");
  });

  it("never opens on a done question", () => {
    const done = bank.slice(1).map((q) => q.id);
    for (let i = 0; i < 20; i++) {
      const run = startRun(bank, { done, categories: none, rating: 1000, random: Math.random });
      expect(run.status === "playing" && run.state.current.id).toBe(bank[0]!.id);
    }
  });

  it("stays inside the category filter", () => {
    const category = bank[0]!.category;
    const run = startRun(bank, { done: [], categories: new Set([category]), rating: 1000, random: Math.random });
    expect(run.status).toBe("playing");
    if (run.status !== "playing") return;
    expect(run.playable.every((q) => q.category === category)).toBe(true);
  });

  it("is complete when every question in the filter is done", () => {
    const category = bank[0]!.category;
    const done = bank.filter((q) => q.category === category).map((q) => q.id);
    const run = startRun(bank, { done, categories: new Set([category]), rating: 1000, random: Math.random });
    expect(run.status).toBe("complete");
  });

  it("is empty when the filter matches nothing", () => {
    const run = startRun(bank, { done: [], categories: new Set(["no-such-category"]), rating: 1000, random: Math.random });
    expect(run.status).toBe("empty");
  });

  it("plays the whole filter once, with no repeats, then reports the bank spent", () => {
    const category = bank[0]!.category;
    const run = startRun(bank, { done: [], categories: new Set([category]), rating: 1000, random: Math.random });
    if (run.status !== "playing") throw new Error("expected a run");
    let state = run.state;
    const shown: string[] = [state.current.id];
    for (let i = 0; i < run.playable.length + 2 && !state.exhausted; i++) {
      state = sessionReducer(state, { type: "answer", option: state.current.options[0]! });
      state = sessionReducer(state, {
        type: "next", bank: run.playable, categories: new Set([category]), rating: 1000, random: Math.random,
      });
      if (!state.exhausted) shown.push(state.current.id);
    }
    expect(state.exhausted).toBe(true);
    expect(new Set(shown).size).toBe(shown.length);
    expect(shown.length).toBeLessThanOrEqual(run.playable.length);
  });

  it("scores a pick on the device through the shared session", () => {
    const run = startRun(bank, { done: [], categories: none, rating: 1000, random: Math.random });
    if (run.status !== "playing") throw new Error("expected a run");
    const right = grade(run.state.current, "").answer;
    const after = progressAfter(run.state, right, EMPTY_PROGRESS, 1);
    expect(after?.correct).toBe(1);
    expect(after?.completed).toContain(run.state.current.id);
    expect(progressAfter(run.state, "not an option", EMPTY_PROGRESS, 1)).toBeNull();
  });
});
