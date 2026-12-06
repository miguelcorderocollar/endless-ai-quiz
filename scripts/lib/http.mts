/**
 * The polite HTTP client the live content checks share (#72): one request
 * budget per host, a timeout on every call, and retries with jitter on the
 * answers that mean "try later" (429 and 5xx) or on a network error.
 *
 * Everything that touches time or the network is injectable, so the tests drive
 * a fake clock and a fake `fetch` and never sleep.
 */

/** The slice of `Response` the client and its callers use. */
export type HttpResponse = Pick<Response, "ok" | "status" | "headers" | "text">;

export type HttpOptions = {
  fetch?: (url: string, init?: RequestInit) => Promise<HttpResponse>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** In [0, 1). Spreads the retries of parallel workers apart. */
  random?: () => number;
  /** Extra tries after the first. */
  retries?: number;
  /**
   * Backoff before retry n is `baseDelayMs * 2^n`, capped at `maxDelayMs`, then
   * jittered down by up to half. A server's `Retry-After` is a floor: it is
   * jittered up by at most a quarter, never down, and capped at `maxDelayMs`
   * (60 s by default).
   */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Least gap between two request starts to the same host. */
  minIntervalMs?: number;
  timeoutMs?: number;
};

export type HttpClient = {
  request(url: string, init?: RequestInit): Promise<HttpResponse>;
};

/** A status that says "later", not "no". */
export const isRetryable = (status: number) => status === 429 || status >= 500;

/** `Retry-After` as milliseconds, for the seconds form only (the date form is rare and not worth parsing). */
export function retryAfterMs(res: Pick<HttpResponse, "headers">): number | null {
  const seconds = Number(res.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

export function createHttpClient(opts: HttpOptions = {}): HttpClient {
  const {
    fetch: doFetch = (url, init) => fetch(url, init),
    sleep = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
    random = Math.random,
    retries = 3,
    baseDelayMs = 1000,
    maxDelayMs = 60_000,
    minIntervalMs = 250,
    timeoutMs = 15_000,
  } = opts;

  /** The next moment a request to each host may start. Reserved synchronously, so parallel callers queue instead of racing. */
  const nextSlot = new Map<string, number>();

  async function throttle(host: string): Promise<void> {
    const start = Math.max(now(), nextSlot.get(host) ?? 0);
    nextSlot.set(host, start + minIntervalMs);
    if (start > now()) await sleep(start - now());
  }

  const backoff = (attempt: number, hinted: number | null) => {
    // `Retry-After` is a floor, capped at maxDelayMs (60 s by default), never jittered down.
    if (hinted !== null) return Math.round(Math.min(maxDelayMs, hinted * (1 + random() / 4)));
    return Math.round(Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) * (0.5 + random() / 2));
  };

  async function request(url: string, init: RequestInit = {}): Promise<HttpResponse> {
    const host = new URL(url).host;
    for (let attempt = 0; ; attempt++) {
      await throttle(host);
      let delay: number;
      try {
        const res = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs), ...init });
        if (!isRetryable(res.status) || attempt >= retries) return res;
        delay = backoff(attempt, retryAfterMs(res));
      } catch (e) {
        if (attempt >= retries) throw e;
        delay = backoff(attempt, null);
      }
      // The whole host waits out a rate limit, not just this caller.
      nextSlot.set(host, Math.max(nextSlot.get(host) ?? 0, now() + delay));
      await sleep(delay);
    }
  }

  return { request };
}

/** Runs `fn` over `items` with at most `limit` in flight. Results keep the order of `items`. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
