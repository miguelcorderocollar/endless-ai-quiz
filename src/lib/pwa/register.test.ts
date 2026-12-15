import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerWorker, UPDATE_CHECK_INTERVAL_MS, type WorkerRegistration } from "./register";

/** A registration whose `update` is a spy, and a document that records listeners. */
function harness(options: { register?: () => Promise<WorkerRegistration> } = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const document = {
    visibilityState: "visible" as string,
    addEventListener: (type: string, listener: () => void) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
  };
  const update = vi.fn(() => Promise.resolve());
  const registration = {
    waiting: null,
    installing: null,
    addEventListener: vi.fn(),
    update,
  } as unknown as WorkerRegistration;
  const register = vi.fn(options.register ?? (() => Promise.resolve(registration)));
  const onUpdateReady = vi.fn();
  const env = {
    container: { register, controller: null },
    document,
    onUpdateReady,
  };
  const listenerCount = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  const show = (state: string) => {
    document.visibilityState = state;
    for (const listener of listeners.get("visibilitychange") ?? []) listener();
  };
  return { env, register, update, registration, onUpdateReady, listenerCount, show };
}

/** Lets the registration promise resolve. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("registerWorker", () => {
  it("registers the worker with a fresh script fetch every time", async () => {
    const { env, register } = harness();
    registerWorker(env);

    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
  });

  it("checks for an update when the tab becomes visible, not when it hides", async () => {
    const { env, update, show } = harness();
    registerWorker(env);
    await settle();

    show("hidden");
    expect(update).not.toHaveBeenCalled();
    show("visible");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("checks for an update every hour", async () => {
    const { env, update } = harness();
    registerWorker(env);
    await settle();

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS - 1);
    expect(update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * UPDATE_CHECK_INTERVAL_MS);
    expect(update).toHaveBeenCalledTimes(3);
  });

  it("has nothing to check before the registration resolves", async () => {
    const { env, update, show } = harness({ register: () => new Promise(() => {}) });
    registerWorker(env);

    show("visible");
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);

    expect(update).not.toHaveBeenCalled();
  });

  it("swallows a registration that fails, as where workers are blocked", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const { env, show, update } = harness({
      register: () => Promise.reject(new DOMException("blocked", "SecurityError")),
    });

    expect(() => registerWorker(env)).not.toThrow();
    await settle();
    show("visible");
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    // Let Node deliver any unhandled rejection before looking.
    await vi.advanceTimersByTimeAsync(0);
    process.off("unhandledRejection", unhandled);

    expect(unhandled).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("swallows an update that fails, as when the network is down", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const { env, update, show } = harness();
    update.mockImplementation(() => Promise.reject(new TypeError("Failed to update a ServiceWorker")));
    registerWorker(env);
    await settle();

    show("visible");
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    await vi.advanceTimersByTimeAsync(0);
    process.off("unhandledRejection", unhandled);

    expect(update).toHaveBeenCalledTimes(2);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("stops checking, and removes its listener, when told to", async () => {
    const { env, update, show, listenerCount } = harness();
    const stop = registerWorker(env);
    await settle();
    expect(listenerCount()).toBe(1);

    stop();
    show("visible");
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);

    expect(listenerCount()).toBe(0);
    expect(update).not.toHaveBeenCalled();
  });

  it("offers the update at once when a worker is already waiting", async () => {
    const { env, registration, onUpdateReady } = harness();
    Object.assign(registration, { waiting: {} });
    registerWorker(env);
    await settle();

    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it("offers the update once a new worker installs behind a running one", async () => {
    const { env, registration, onUpdateReady } = harness();
    registerWorker(env);
    await settle();

    const addEventListener = registration.addEventListener as unknown as ReturnType<typeof vi.fn>;
    const [, onFound] = addEventListener.mock.calls.find(([type]) => type === "updatefound")! as [string, () => void];
    const incoming = { state: "installing", addEventListener: vi.fn() };
    Object.assign(registration, { installing: incoming });
    onFound();
    const onState = incoming.addEventListener.mock.calls[0]![1] as () => void;

    // First install ever: no controller yet, so there is nothing to update.
    incoming.state = "installed";
    onState();
    expect(onUpdateReady).not.toHaveBeenCalled();

    // A deploy: a controller is running the previous worker.
    env.container.controller = {} as never;
    onState();
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });
});
