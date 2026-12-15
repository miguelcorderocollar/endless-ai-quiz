/**
 * The fourteen categories, with no dependency: the browser, the shared quiz
 * core and the Expo app read them without loading zod (#71). The zod schema
 * that enforces them lives in `schema.ts` and is for Node and Convex.
 */

export const CATEGORIES = [
  { prefix: "hst", key: "history", label: "History" },
  { prefix: "ppl", key: "people", label: "People" },
  { prefix: "lab", key: "labs", label: "Labs" },
  { prefix: "mod", key: "models", label: "Models" },
  { prefix: "tec", key: "technology", label: "Technology" },
  { prefix: "hwr", key: "hardware", label: "Hardware" },
  { prefix: "pap", key: "papers", label: "Papers" },
  { prefix: "ben", key: "benchmarks", label: "Benchmarks" },
  { prefix: "mem", key: "memes", label: "Memes" },
  { prefix: "eth", key: "ethics", label: "Ethics" },
  { prefix: "bus", key: "business", label: "Business" },
  { prefix: "pro", key: "products", label: "Products" },
  { prefix: "oss", key: "open-source", label: "Open source" },
  { prefix: "con", key: "concepts", label: "Concepts" },
] as const;

export type CategoryKey = (typeof CATEGORIES)[number]["key"];

export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key) as [CategoryKey, ...CategoryKey[]];

export const CATEGORY_PREFIXES = CATEGORIES.map((c) => c.prefix);

export function categoryLabel(key: CategoryKey): string {
  return CATEGORIES.find((c) => c.key === key)?.label ?? key;
}

export const PREFIX_BY_KEY = Object.fromEntries(
  CATEGORIES.map((c) => [c.key, c.prefix]),
) as Record<CategoryKey, string>;
