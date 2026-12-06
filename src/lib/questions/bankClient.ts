import type { BankRow } from "./bankCodec";
import type { Question } from "./schema";
import { bankMeta, parseBankFile } from "./bankFile";

/**
 * The browser's bank (#105): `public/bank.json`, the whole validated content
 * bank in one stable-URL file. `src/lib/content/bankBundle.ts` generates it on
 * every build (`next.config.ts`); this module fetches it. It is the one source
 * of questions the web plays from (#67), online or off: `loadBank` fetches it
 * once per page load and the rest of the web reads it through `loadedBank`.
 *
 * Why a JSON file instead of importing the content modules: hashed chunk names
 * are unknowable until after the build, so a dynamic `import()` of the content
 * can 404 offline. A stable URL is precached by the service worker by name and
 * always resolves.
 *
 * The row check is `parseBankFile`, shared with the native app's baked-in bank,
 * so a corrupt row is judged the same way on both sides. The Node-side reader of
 * `content/questions` is `readContentBank` in `src/lib/content/read.ts`.
 */

/**
 * The URL the service worker precaches and this module fetches. A named
 * export so the contract test pins it: both sides must name the same file or
 * offline play 404s.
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
 * The bank if it has already loaded this page load, else null. Synchronous;
 * `loadBank()` fills it.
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
  // One fetch at a time, however many callers ask before it resolves.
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
    // Full schema parse, not a shape check; see `parseBankFile`. It also
    // refuses a bank encoded under another key scheme (a sampled check, #194),
    // which lands here as "no bank"; a stray undecodable row is kept and
    // skipped by the draw instead. The service
    // worker's `isGoodBank` is a shape check only (it cannot import the
    // codec), so a stale cached bank from before a key change is judged here;
    // its background refresh has replaced it by the next load.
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
