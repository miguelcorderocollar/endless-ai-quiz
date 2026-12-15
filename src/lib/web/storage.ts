/**
 * The one door to the browser's localStorage (#175). Every web store (progress,
 * filter, caches, install prompt, outbox, account state) reads and writes
 * through here, so the window guard and the swallow-on-failure are written
 * once: on the server there is no `window`, and in private browsing or over
 * quota storage throws. Either way the app keeps running on its in-memory
 * state, because everything stored here is a nicety, not a requirement.
 *
 * Reads take a sanitizer (AGENTS.md: everything read back is validated), so no
 * caller ever casts `JSON.parse` output straight to a type.
 */

/** The raw string under `key`, or null when absent or unavailable. */
export function readItem(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeItem(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private browsing, quota: nothing to do, and not worth surfacing */
  }
}

export function removeItem(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* unavailable */
  }
}

/**
 * The value under `key`, parsed and passed through `sanitize`. A missing key,
 * unavailable storage or unparseable JSON is `fallback`; anything that parses
 * is the sanitizer's to judge.
 */
export function readJson<T>(key: string, sanitize: (raw: unknown) => T, fallback: T): T {
  const raw = readItem(key);
  if (!raw) return fallback;
  try {
    return sanitize(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  writeItem(key, JSON.stringify(value));
}

/** Removes every key `match` accepts. */
export function removeKeys(match: (key: string) => boolean): void {
  if (typeof window === "undefined") return;
  try {
    const store = window.localStorage;
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
    for (const key of keys) {
      if (key !== null && match(key)) store.removeItem(key);
    }
  } catch {
    /* unavailable */
  }
}

/** Whether any key `match` accepts is stored. False when storage is unavailable. */
export function hasKey(match: (key: string) => boolean): boolean {
  if (typeof window === "undefined") return false;
  try {
    const store = window.localStorage;
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key !== null && match(key)) return true;
    }
    return false;
  } catch {
    return false;
  }
}
