import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("loadBank on a half-dead connection (#91)", () => {
  it("bounds the fetch by BANK_TIMEOUT_MS and reports no bank when it fires", async () => {
    vi.resetModules();
    // `AbortSignal.timeout` runs on the platform's clock, not fake timers, so
    // the test hands loadBank a signal it fires itself and checks the bound.
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    // A fetch that never answers, and rejects when its signal aborts.
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
      }),
    );
    const { loadBank, BANK_TIMEOUT_MS } = await import("./bankClient");
    expect(BANK_TIMEOUT_MS).toBe(5_000);
    let result: unknown = "pending";
    void loadBank().then((bank) => { result = bank; });
    await Promise.resolve();
    expect(spy).toHaveBeenCalledWith(BANK_TIMEOUT_MS);
    expect(result).toBe("pending");
    timeout.abort(new DOMException("timed out", "TimeoutError"));
    await vi.waitFor(() => expect(result).toBeNull());
  });
});
