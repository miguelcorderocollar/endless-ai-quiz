import { CATEGORY_KEYS } from "../questions/schema";

const KEY = "endless-ai:filter:v1";

const KNOWN = new Set<string>(CATEGORY_KEYS);

/**
 * The category keys in a stored filter that still exist, without repeats. A
 * renamed or removed key (an older build, a hand edit) is dropped instead of
 * kept: a filter naming only dead keys would otherwise match nothing and leave
 * the player on an empty quiz. Dropping every key falls back to the whole bank.
 */
export function sanitizeFilter(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((c): c is string => typeof c === "string" && KNOWN.has(c)))];
}

/** Category filter for fun-mode play (#12). Empty = whole bank. */
export function readFilter(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeFilter(parsed);
  } catch {
    return [];
  }
}

export function writeFilter(categories: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(categories));
  } catch {
    /* filter is a nicety, not a requirement */
  }
}
