import type { BankRow } from "./bankCodec";
import type { Question } from "./schema";
import { bankMeta, parseBankFile } from "./bankFile";

/**
 * The bundled fallback bank (#17): `public/bank.json`, a stable-URL snapshot
 * of the validated content bank generated on every build (`next.config.ts`).
 *
 * Why a JSON file instead of importing the content modules: the fallback is
 * only ever needed on a device that never fetched the app's hashed chunks
 * while online, and hashed chunk names are unknowable until after the build —
 * so a dynamic `import()` of the content can 404 offline. A stable URL is
 * precached by the service worker by name and always resolves. It is the one
 * source of questions the web plays from (#67): fetched once per page load by
 * `loadBank`, online or off.
 *
 * The row check is `parseBankFile`, shared with the native app's baked-in bank,
 * so a corrupt row is judged the same way on both sides.
 */

/**
 * The URL the service worker precaches and this module fetches. A named
 * export so the contract test pins it: both sides must name the same file or
 * the offline fallback 404s.
 */
export const BANK_JSON_URL = "/bank.json";

export type LoadedBank = {
  version: string;
  generatedAt: string;
  /** Decoded rows, schema-checked. */
  questions: Question[];
  /**
   * The same rows as stored, with `answerKey` instead of `answer` (#105), so a
   * caller can grade with `grade(row, picked)` from the core without holding
   * the plain answer.
   */
  rows: BankRow[];
};

/** How long a bank fetch (headers and body) may take before it counts as unreachable. */
export const BANK_TIMEOUT_MS = 5_000;

let cached: LoadedBank | null = null;
let inflight: Promise<LoadedBank | null> | null = null;

/**
 * The bank if it has already loaded this page load, else null. Synchronous, so
 * grading a pick never waits on a fetch (#91); `loadBank()` warms it.
 */
export function loadedBank(): LoadedBank | null {
  return cached;
}

/**
 * The versioned bank (#105), fetched once per page load and kept for the rest
 * of it, so a deploy mid-session never swaps questions under a player.
 *
 * `cache: "no-cache"` makes the browser revalidate with the server instead of
 * trusting its HTTP cache. The service worker answers from its last good copy
 * first and refreshes that copy in the background, so a newer version is what
 * the next launch sees, and with the network cut a reload still plays.
 */
export function loadBank(): Promise<LoadedBank | null> {
  if (cached) return Promise.resolve(cached);
  // One fetch at a time: the draw and the bank load start together (#91) and
  // both ask for it.
  inflight ??= fetchBank().finally(() => { inflight = null; });
  return inflight;
}

async function fetchBank(): Promise<LoadedBank | null> {
  try {
    // Bounded: a half-dead connection must end in "no bank" (a skip, a named
    // frame), not in a pick or a first paint that waits for minutes (#91).
    const response = await fetch(BANK_JSON_URL, {
      cache: "no-cache",
      signal: AbortSignal.timeout(BANK_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const file: unknown = await response.json();
    const meta = bankMeta(file);
    // Full schema parse, not a shape check; see `parseBankFile`.
    const questions = parseBankFile(file);
    if (!meta || questions.length === 0) return null;
    const kept = new Set(questions.map((q) => q.id));
    const rows = ((file as { questions: BankRow[] }).questions).filter((r) => kept.has(r.id));
    cached = { ...meta, questions, rows };
    return cached;
  } catch {
    return null;
  }
}

/** The whole published content bank, in file order. Empty when unreachable. */
export async function loadFallbackBank(): Promise<Question[]> {
  return (await loadBank())?.questions ?? [];
}
