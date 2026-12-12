import { describe, expect, it, vi } from "vitest";

import { type HttpResponse, createHttpClient, isRetryable, mapLimit, retryAfterMs } from "../../../scripts/lib/http.mts";
import { BREAKER_LIMIT, finalTitle, makeRequest } from "../../../scripts/lib/wikipedia.mts";

const res = (status: number, body = "", headers: Record<string, string> = {}): HttpResponse => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(headers),
  text: async () => body,
});

/** A fake clock: `sleep` advances it, so tests assert on timing without waiting. */
function clock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
}

describe("createHttpClient", () => {
  it("returns a good response at once", async () => {
    const c = clock();
    const fetch = vi.fn().mockResolvedValue(res(200, "ok"));
    const client = createHttpClient({ fetch, ...c, minIntervalMs: 0 });
    expect((await client.request("https://a.test/x")).status).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
    expect(c.sleeps).toEqual([]);
  });

  it("retries 429 and 5xx with jittered, growing backoff, then returns the last answer", async () => {
    const c = clock();
    const fetch = vi.fn().mockResolvedValue(res(503));
    const client = createHttpClient({ fetch, ...c, minIntervalMs: 0, retries: 3, baseDelayMs: 1000, random: () => 0.5 });
    expect((await client.request("https://a.test/x")).status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(4);
    // 1000, 2000, 4000 ms ceilings, each scaled by 0.5 + 0.5 * 0.5 = 0.75.
    expect(c.sleeps).toEqual([750, 1500, 3000]);
  });

  it("jitters: two workers do not retry in lockstep", async () => {
    const delays = [0, 0.99].map(async (r) => {
      const c = clock();
      const client = createHttpClient({ fetch: vi.fn().mockResolvedValueOnce(res(429)).mockResolvedValue(res(200)), ...c, minIntervalMs: 0, random: () => r });
      await client.request("https://a.test/x");
      return c.sleeps[0]!;
    });
    const [low, high] = await Promise.all(delays);
    expect(high! - low!).toBeGreaterThan(400);
  });

  it("recovers when a retry succeeds", async () => {
    const c = clock();
    const fetch = vi.fn().mockResolvedValueOnce(res(429)).mockResolvedValueOnce(res(502)).mockResolvedValue(res(200));
    const client = createHttpClient({ fetch, ...c, minIntervalMs: 0 });
    expect((await client.request("https://a.test/x")).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("does not retry a 404 or a 403: those are answers", async () => {
    for (const status of [404, 403, 405]) {
      const fetch = vi.fn().mockResolvedValue(res(status));
      await createHttpClient({ fetch, ...clock(), minIntervalMs: 0 }).request("https://a.test/x");
      expect(fetch).toHaveBeenCalledOnce();
    }
  });

  it("treats Retry-After as a floor: jittered up by at most a quarter, never down, capped at maxDelayMs", async () => {
    const c = clock();
    const fetch = vi.fn().mockResolvedValueOnce(res(429, "", { "retry-after": "5" })).mockResolvedValueOnce(res(429, "", { "retry-after": "5" })).mockResolvedValueOnce(res(429, "", { "retry-after": "600" })).mockResolvedValue(res(200));
    let r = 0;
    const client = createHttpClient({ fetch, ...c, minIntervalMs: 0, maxDelayMs: 20_000, random: () => [0, 1, 1][r++]! });
    await client.request("https://a.test/x");
    expect(c.sleeps).toEqual([5000, 6250, 20_000]);
  });

  it("retries a network error and rethrows it once the tries run out", async () => {
    const c = clock();
    const fetch = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    const client = createHttpClient({ fetch, ...c, minIntervalMs: 0, retries: 2 });
    await expect(client.request("https://a.test/x")).rejects.toThrow("ECONNRESET");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("gives every request a timeout signal, which a caller can still override", async () => {
    const fetch = vi.fn().mockResolvedValue(res(200));
    const client = createHttpClient({ fetch, ...clock(), minIntervalMs: 0, timeoutMs: 5 });
    await client.request("https://a.test/x");
    expect(fetch.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
    const own = new AbortController().signal;
    await client.request("https://a.test/x", { signal: own });
    expect(fetch.mock.calls[1]![1].signal).toBe(own);
  });

  it("really aborts a request that outlives the timeout", async () => {
    const hang = (_url: string, init?: RequestInit) =>
      new Promise<HttpResponse>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const client = createHttpClient({ fetch: hang, sleep: async () => {}, retries: 0, timeoutMs: 20, minIntervalMs: 0 });
    await expect(client.request("https://a.test/x")).rejects.toThrow("aborted");
  });

  describe("per-host throttle", () => {
    it("spaces requests to one host by minIntervalMs, even when started together", async () => {
      // A frozen clock: the slots are reserved synchronously when each request
      // starts, so the sleeps they ask for are the spacing. Real time made this
      // flaky (a 33 ms gap against a 35 ms floor under load).
      const sleeps: number[] = [];
      const fetch = vi.fn().mockResolvedValue(res(200));
      const client = createHttpClient({
        fetch,
        now: () => 1_000_000,
        sleep: async (ms: number) => {
          sleeps.push(ms);
        },
        minIntervalMs: 40,
      });
      await Promise.all(["a", "b", "c"].map((p) => client.request(`https://wiki.test/${p}`)));
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(sleeps).toEqual([40, 80]);
    });

    it("does not make one host wait for another", async () => {
      const c = clock();
      const starts: number[] = [];
      const fetch = vi.fn(async () => {
        starts.push(c.now());
        return res(200);
      });
      const client = createHttpClient({ fetch, ...c, minIntervalMs: 500 });
      await Promise.all(["https://one.test/", "https://two.test/", "https://three.test/"].map((u) => client.request(u)));
      expect(new Set(starts).size).toBe(1);
    });

    it("makes the whole host wait out a rate limit, not only the caller that hit it", async () => {
      const c = clock();
      const fetch = vi.fn().mockResolvedValueOnce(res(429, "", { "retry-after": "10" })).mockResolvedValue(res(200));
      const client = createHttpClient({ fetch, ...c, minIntervalMs: 100, random: () => 1 });
      const first = client.request("https://wiki.test/a");
      await Promise.resolve();
      const second = client.request("https://wiki.test/b");
      await Promise.all([first, second]);
      // The second request had to wait behind the 10 s the first one was told to back off.
      expect(c.now() - 1_000_000).toBeGreaterThanOrEqual(10_000);
    });
  });
});

describe("isRetryable / retryAfterMs", () => {
  it("retries 429 and 5xx only", () => {
    expect([200, 301, 403, 404, 405].some(isRetryable)).toBe(false);
    expect([429, 500, 502, 503, 504].every(isRetryable)).toBe(true);
  });

  it("reads Retry-After in seconds and ignores anything else", () => {
    expect(retryAfterMs(res(429, "", { "retry-after": "3" }))).toBe(3000);
    expect(retryAfterMs(res(429, "", { "retry-after": "soon" }))).toBeNull();
    expect(retryAfterMs(res(429))).toBeNull();
  });
});

describe("mapLimit", () => {
  it("never runs more than the limit at once and keeps result order", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3, 0, 6, 7, 8, 9], 3, async (n) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight--;
      return n * 2;
    });
    expect(out).toEqual([10, 2, 8, 4, 6, 0, 12, 14, 16, 18]);
    expect(peak).toBe(3);
  });

  it("handles an empty list and a limit above the length", async () => {
    expect(await mapLimit([], 8, async (n: number) => n)).toEqual([]);
    expect(await mapLimit([1, 2], 8, async (n) => n + 1)).toEqual([2, 3]);
  });
});

describe("wikipedia request", () => {
  const client = (...responses: HttpResponse[]) => ({ request: vi.fn().mockImplementation(async () => responses.shift() ?? res(500)) });
  const json = (o: unknown) => res(200, JSON.stringify(o));
  const url = "https://x.test/";

  it("returns the parsed body", async () => {
    expect(await makeRequest({ client: client(json({ query: {} })), sleep: async () => {} })(url)).toEqual({ query: {} });
  });

  it("retries an API-level rate limit and a non-JSON 200, then succeeds", async () => {
    const c = client(json({ error: { code: "ratelimited" } }), json({ query: { pages: [] } }));
    const sleep = vi.fn(async () => {});
    expect(await makeRequest({ client: c, sleep })(url)).toEqual({ query: { pages: [] } });
    expect(c.request).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledOnce();
    const html = client(res(200, "<html>busy</html>"), json({ query: {} }));
    expect(await makeRequest({ client: html, sleep })(url)).toEqual({ query: {} });
  });

  it("returns null, not a missing page, when the client gave up on an HTTP error or a network error", async () => {
    const limited = client(res(429));
    expect(await makeRequest({ client: limited, sleep: async () => {} })(url)).toBeNull();
    expect(limited.request).toHaveBeenCalledOnce(); // the client already retried; no second round
    const down = { request: vi.fn().mockRejectedValue(new Error("down")) };
    expect(await makeRequest({ client: down, sleep: async () => {} })(url)).toBeNull();
  });

  it("stops calling Wikipedia after BREAKER_LIMIT failures in a row, so a rate limit costs seconds, not hours", async () => {
    const down = { request: vi.fn().mockResolvedValue(res(429)) };
    const request = makeRequest({ client: down, sleep: async () => {} });
    for (let i = 0; i < BREAKER_LIMIT + 5; i++) expect(await request(url)).toBeNull();
    expect(down.request).toHaveBeenCalledTimes(BREAKER_LIMIT);
  });

  it("a success resets the breaker count", async () => {
    const c = client(res(429), json({ query: {} }), res(429), json({ query: {} }), res(429), json({ query: {} }));
    const request = makeRequest({ client: c, sleep: async () => {} });
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await request(url));
    expect(results.map((r) => r !== null)).toEqual([false, true, false, true, false, true]);
  });
});

describe("finalTitle", () => {
  it("follows a normalization and then a redirect, which a single lookup missed (vLLM)", () => {
    const canonical = new Map([["vLLM", "VLLM"], ["VLLM", "VLLM (software)"]]);
    expect(finalTitle(canonical, "vLLM")).toBe("VLLM (software)");
  });

  it("returns the title itself when nothing maps, and survives a loop", () => {
    expect(finalTitle(new Map(), "OpenAI")).toBe("OpenAI");
    expect(finalTitle(new Map([["A", "B"], ["B", "A"]]), "A")).toMatch(/^[AB]$/);
  });
});
