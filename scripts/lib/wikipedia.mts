import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { createHash } from "crypto";

import { type HttpClient, createHttpClient } from "./http.mts";

const CACHE_DIR = join(process.cwd(), "scripts", ".cache", "wikipedia");
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const API = "https://en.wikipedia.org/w/api.php";
const USER_AGENT = "EndlessAI-QuestionValidator/0.1 (content QA)";

/** Wikipedia refuses exlimit above 1 for whole article extracts, so lead sections batch and bodies do not. */
export const INTRO_BATCH_SIZE = 20;

type CacheEntry = {
  fetchedAt: string;
  title: string;
  intro: string;
  text?: string;
  textFetchedAt?: string;
};

const cachePath = (title: string) =>
  join(CACHE_DIR, `${createHash("sha1").update(title).digest("hex")}.json`);

function readCache(title: string): CacheEntry | null {
  const path = cachePath(title);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as CacheEntry;
  } catch {
    return null;
  }
}

function writeCache(title: string, entry: CacheEntry) {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(cachePath(title), JSON.stringify(entry));
}

/**
 * One lead-section lookup: the resolved title and text, or why there is none.
 * `transient` means the lookup itself failed (Wikipedia was busy or down), so
 * nothing is known about the article.
 */
export type WikiIntroResult =
  | { ok: true; title: string; intro: string }
  | { ok: false; reason: string; transient?: boolean };

/** The default client: Wikipedia asks for serial use, so a little more than one request a second would be rude. */
const wikiClient = createHttpClient({ minIntervalMs: 300, retries: 2, baseDelayMs: 1500 });

type WikiApiResponse = {
  query?: {
    redirects?: Array<{ from: string; to: string }>;
    normalized?: Array<{ from: string; to: string }>;
    pages?: Array<{ title: string; missing?: string; extract?: string }>;
  };
} | null;

/**
 * Follows the API's `normalized` and `redirects` maps to the final title. They
 * chain: "vLLM" is first normalized to "VLLM", which then redirects to the real
 * page, so a single lookup lands on a title that is not in the result.
 */
export function finalTitle(canonical: Map<string, string>, title: string): string {
  let current = title;
  for (let hops = 0; hops < 5; hops++) {
    const next = canonical.get(current);
    if (next === undefined || next === current) break;
    current = next;
  }
  return current;
}

/** API-level errors that mean "later" even though the HTTP status was 200. */
const BUSY_CODES = new Set(["ratelimited", "maxlag", "readonly"]);

/** After this many failed calls in a row, Wikipedia is treated as down for the rest of the run. */
export const BREAKER_LIMIT = 2;

/**
 * Builds the API caller. It returns `null` when the call failed (network, 429,
 * 5xx after the client's own retries, or an API "busy" error): callers report
 * that as transient, never as a missing article.
 *
 * It also trips a breaker: once `BREAKER_LIMIT` calls fail back to back (a rate
 * limit that outlasts every retry, or an outage), further calls return `null`
 * at once. Otherwise a run against a host that is saying "come back in a
 * minute" spends minutes of backoff on each of hundreds of questions, and the
 * answer is the same: they are all `unchecked`.
 */
export function makeRequest({
  client = wikiClient,
  tries = 2,
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
}: {
  client?: HttpClient;
  tries?: number;
  sleep?: (ms: number) => Promise<void>;
} = {}) {
  let failedInARow = 0;
  const fail = () => {
    failedInARow++;
    return null;
  };

  return async function request(url: string): Promise<WikiApiResponse> {
    if (failedInARow >= BREAKER_LIMIT) return null;
    // The client retries HTTP-level trouble itself; this loop is for a 200 whose
    // body says "busy" or is not JSON, which it cannot see.
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        const res = await client.request(url, { headers: { "User-Agent": USER_AGENT } });
        if (!res.ok) return fail();
        const body = await res.text();
        if (body.trimStart().startsWith("{")) {
          const data = JSON.parse(body) as NonNullable<WikiApiResponse> & { error?: { code?: string } };
          if (!BUSY_CODES.has(data.error?.code ?? "")) {
            failedInARow = 0;
            return data;
          }
        }
      } catch {
        return fail();
      }
      if (attempt < tries - 1) await sleep(1000 * 2 ** attempt * (0.5 + Math.random() / 2));
    }
    return fail();
  };
}

const request = makeRequest();

const DISAMBIGUATION = /^(disambiguation|list of|index of|outline of|timeline of|glossary of)/i;
const DISAMBIGUATION_BODY = /^[^.!?]{0,120}\bmay refer to\b/i;

function isDisambiguation(title: string, extract: string): boolean {
  return DISAMBIGUATION.test(title) || DISAMBIGUATION_BODY.test(extract.trim());
}

function classify(title: string, extract: string | null) {
  if (extract === null) return { reason: `no wikipedia article titled "${title}"` };
  if (isDisambiguation(title, extract)) {
    return { reason: `"${title}" is a disambiguation or list page, not an article about a subject` };
  }
  if (extract.trim().length < 80) {
    return { reason: `article "${title}" has no usable text` };
  }
  return null;
}

/** Fetches lead sections for many titles at once. Cheap, and it backs the strong grounding check. */
export async function resolveIntros(
  titles: string[],
  offline = false,
): Promise<Map<string, WikiIntroResult>> {
  const out = new Map<string, WikiIntroResult>();
  const pending: string[] = [];

  for (const title of titles) {
    const cached = readCache(title);
    if (cached && Date.now() - Date.parse(cached.fetchedAt) < CACHE_TTL_MS) {
      out.set(title, {
        ok: true,
        title: cached.title,
        intro: cached.intro,
      });
    } else {
      pending.push(title);
    }
  }

  if (offline) {
    for (const title of pending) {
      const cached = readCache(title);
      out.set(
        title,
        cached
          ? { ok: true, title: cached.title, intro: cached.intro }
          : { ok: false, reason: "not checked (offline mode)" },
      );
    }
    return out;
  }

  for (let i = 0; i < pending.length; i += INTRO_BATCH_SIZE) {
    const batch = pending.slice(i, i + INTRO_BATCH_SIZE);
    const url = `${API}?action=query&format=json&formatversion=2&redirects=1&prop=extracts&explaintext=1&exintro=1&exlimit=20&titles=${encodeURIComponent(batch.join("|"))}`;
    const data = await request(url);

    if (!data) {
      for (const title of batch) {
        out.set(title, { ok: false, reason: "wikipedia api unreachable", transient: true });
      }
      continue;
    }

    const canonical = new Map<string, string>();
    for (const r of [...(data.query?.redirects ?? []), ...(data.query?.normalized ?? [])]) {
      canonical.set(r.from, r.to);
    }
    const byTitle = new Map<string, string | null>();
    for (const page of data.query?.pages ?? []) {
      byTitle.set(page.title, page.missing !== undefined ? null : (page.extract ?? ""));
    }

    for (const original of batch) {
      const resolved = finalTitle(canonical, original);
      const extract = byTitle.get(resolved);

      if (extract === undefined) {
        out.set(original, { ok: false, reason: "wikipedia api returned no entry" });
        continue;
      }

      const problem = classify(resolved, extract);
      if (problem) {
        out.set(original, { ok: false, reason: problem.reason });
        continue;
      }

      const existing = readCache(original);
      writeCache(original, {
        fetchedAt: new Date().toISOString(),
        title: resolved,
        intro: extract!,
        ...(existing?.text ? { text: existing.text, textFetchedAt: existing.textFetchedAt } : {}),
      });
      out.set(original, { ok: true, title: resolved, intro: extract! });
    }
  }

  return out;
}

/**
 * Fetches the whole article for one title. Only used to soften an intro miss
 * into a warning. `null` means the article has no text; `undefined` means the
 * fetch failed and nothing is known.
 */
export async function fetchFullText(
  title: string,
): Promise<string | null | undefined> {
  const cached = readCache(title);
  if (cached?.text && Date.now() - Date.parse(cached.textFetchedAt ?? cached.fetchedAt) < CACHE_TTL_MS) {
    return cached.text;
  }

  const url = `${API}?action=query&format=json&formatversion=2&redirects=1&prop=extracts&explaintext=1&titles=${encodeURIComponent(title)}`;
  const data = await request(url);
  if (!data) return undefined;

  const page = (data.query?.pages ?? [])[0];
  const extract = page?.missing !== undefined ? null : (page?.extract ?? null);
  if (!extract) return null;

  const entry: CacheEntry = cached ?? {
    fetchedAt: new Date().toISOString(),
    title: page?.title ?? title,
    intro: extract.slice(0, 1800),
  };
  entry.text = extract;
  entry.textFetchedAt = new Date().toISOString();
  writeCache(title, entry);
  return extract;
}
