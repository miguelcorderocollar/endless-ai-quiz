import { afterEach, describe, expect, it, vi } from "vitest";

import { getNetworkServerSnapshot, getNetworkSnapshot, subscribeNetwork } from "./network";

function stub(onLine: boolean) {
  const added: string[] = [];
  const removed: string[] = [];
  const state = { onLine };
  vi.stubGlobal("navigator", state);
  vi.stubGlobal("window", {
    addEventListener: (type: string) => void added.push(type),
    removeEventListener: (type: string) => void removed.push(type),
  });
  return { state, added, removed };
}

afterEach(() => vi.unstubAllGlobals());

describe("network store", () => {
  it("reads a cold offline boot correctly on the first snapshot, with no listener started", () => {
    const { added } = stub(false);

    expect(getNetworkSnapshot().online).toBe(false);
    expect(added).toEqual([]);
  });

  it("returns the same object while the state is unchanged", () => {
    stub(true);
    expect(getNetworkSnapshot()).toBe(getNetworkSnapshot());
  });

  it("follows navigator.onLine", () => {
    const { state } = stub(true);
    expect(getNetworkSnapshot().online).toBe(true);
    state.onLine = false;
    expect(getNetworkSnapshot().online).toBe(false);
  });

  it("adds its listeners on subscribe and removes them on unsubscribe", () => {
    const { added, removed } = stub(true);

    const unsubscribe = subscribeNetwork(() => {});
    expect(added.sort()).toEqual(["offline", "online"]);

    unsubscribe();
    expect(removed.sort()).toEqual(["offline", "online"]);
  });

  it("renders online on the server", () => {
    expect(getNetworkServerSnapshot().online).toBe(true);
  });
});
