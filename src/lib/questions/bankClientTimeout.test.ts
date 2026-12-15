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

describe("loadBank on a mis-keyed bank (#194)", () => {
  it("reports no bank when every answer key fails to decode, as for a bank that cannot load", async () => {
    vi.resetModules();
    const { encodeQuestion } = await import("./bankCodec");
    const { questionSchema } = await import("./schema");
    const row = encodeQuestion(
      questionSchema.parse({
        id: "con-9001",
        text: "What does the acronym GPU stand for in graphics hardware?",
        options: ["General purpose unit", "Graphical processing unit", "General processing unit", "Graphics processing utility"],
        answer: "Graphical processing unit",
        category: "concepts",
        difficulty: 2,
        explanation:
          "A GPU is a processor built for many small parallel operations rather than one large sequential one, which is why it also trains neural networks.",
        source: { kind: "none" },
        status: "published",
        addedAt: "2026-01-01",
      }),
    );
    const file = {
      version: "v",
      generatedAt: "2026-01-01T00:00:00.000Z",
      count: 1,
      questions: [{ ...row, answerKey: "0".repeat(64) }],
    };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(file)));
    const { loadBank, loadedBank } = await import("./bankClient");
    expect(await loadBank()).toBeNull();
    expect(loadedBank()).toBeNull();
  });
});
