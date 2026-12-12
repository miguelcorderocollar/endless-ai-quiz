import { beforeEach, describe, expect, it, vi } from "vitest";

// react-native is a native module: a stub AppState stands in.
type Listener = (state: string) => void;
const listeners = new Set<Listener>();
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: vi.fn((_type: string, listener: Listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }),
  },
}));

import { flushOnBackground } from "./backgroundFlush";

const emit = (state: string) => listeners.forEach((l) => l(state));

beforeEach(() => listeners.clear());

describe("flushOnBackground (#110)", () => {
  it("flushes when the app goes to the background or becomes inactive", () => {
    const flush = vi.fn();
    flushOnBackground(flush);
    emit("background");
    emit("inactive");
    expect(flush).toHaveBeenCalledTimes(2);
  });

  it("does not flush when the app comes to the foreground", () => {
    const flush = vi.fn();
    flushOnBackground(flush);
    emit("active");
    expect(flush).not.toHaveBeenCalled();
  });

  it("stops listening on cleanup", () => {
    const flush = vi.fn();
    const stop = flushOnBackground(flush);
    stop();
    emit("background");
    expect(flush).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });
});
