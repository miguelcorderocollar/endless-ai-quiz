import { CATEGORY_KEYS, type CategoryKey } from "../questions/categories";

const KNOWN = new Set<string>(CATEGORY_KEYS);

/**
 * The category keys in a stored filter that still exist, without repeats. A
 * renamed or removed key (an older build, a hand edit) is dropped instead of
 * kept: a filter naming only dead keys would otherwise match nothing and leave
 * the player on an empty quiz. Dropping every key falls back to the whole bank.
 * Pure; the web store is `src/lib/web/filter.ts`.
 */
export function sanitizeFilter(raw: unknown): CategoryKey[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((c): c is CategoryKey => typeof c === "string" && KNOWN.has(c)))];
}
