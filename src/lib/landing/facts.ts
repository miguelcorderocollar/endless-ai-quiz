import { CATEGORIES, type CategoryKey } from "../questions/categories";
import { parseQuestion } from "../questions/rowCheck";
import type { Question } from "../questions/schema";

/**
 * The numbers and the sample questions the landing page shows, taken from the
 * bank at build time so a count never drifts from the content.
 *
 * The pages may not read `content/questions` themselves (`src/app` is kept off
 * `fs` and `src/lib/content`, #177), so `next.config.ts` computes this once,
 * where it already bundles the bank, and hands it over as the `LANDING_FACTS`
 * build-time env var. `buildLandingFacts` is pure and takes the questions, so
 * the Node side stays one call and a unit test can pin it.
 */
export type LandingFacts = {
  /** Published questions. 0 when the facts are unavailable. */
  count: number;
  /** Of those, how many link to Wikipedia or a primary source. */
  sourced: number;
  /** Per category, in `CATEGORIES` order, empty categories included. */
  categories: { key: CategoryKey; label: string; count: number }[];
  /** The questions the page plays, in the order asked for; a missing id is skipped. */
  samples: Question[];
};

/**
 * The questions the landing shows, by id. Chosen to be short, well sourced and
 * a spread of categories. An id that leaves the bank is skipped, and each
 * direction copes with fewer samples (the first is the one played in a hero).
 */
export const LANDING_SAMPLE_IDS = ["mod-0083", "mem-0046", "hst-0084", "hst-0013"] as const;

export const EMPTY_LANDING_FACTS: LandingFacts = { count: 0, sourced: 0, categories: [], samples: [] };

export function buildLandingFacts(
  questions: readonly Question[],
  sampleIds: readonly string[] = LANDING_SAMPLE_IDS,
): LandingFacts {
  const published = questions.filter((q) => q.status === "published");
  const perCategory = new Map<string, number>();
  for (const q of published) perCategory.set(q.category, (perCategory.get(q.category) ?? 0) + 1);
  return {
    count: published.length,
    sourced: published.filter((q) => q.source.kind !== "none").length,
    categories: CATEGORIES.map((c) => ({ key: c.key, label: c.label, count: perCategory.get(c.key) ?? 0 })),
    samples: sampleIds.flatMap((id) => published.find((q) => q.id === id) ?? []),
  };
}

function wholeNumber(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * Reads the facts back from the env var. Checked field by field: a missing or
 * malformed value (a unit test, a build whose bank failed to load) gives the
 * empty facts, and the copy then speaks without numbers.
 */
export function parseLandingFacts(raw: string | undefined): LandingFacts {
  if (!raw) return EMPTY_LANDING_FACTS;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY_LANDING_FACTS;
  }
  if (typeof data !== "object" || data === null) return EMPTY_LANDING_FACTS;
  const { count, sourced, categories, samples } = data as Record<string, unknown>;
  const counts = new Map<string, number>();
  if (Array.isArray(categories)) {
    for (const row of categories as unknown[]) {
      if (typeof row !== "object" || row === null) continue;
      const { key, count: n } = row as Record<string, unknown>;
      if (typeof key === "string") counts.set(key, wholeNumber(n));
    }
  }
  const total = wholeNumber(count);
  return {
    count: total,
    sourced: Math.min(wholeNumber(sourced), total),
    categories:
      total === 0 ? [] : CATEGORIES.map((c) => ({ key: c.key, label: c.label, count: counts.get(c.key) ?? 0 })),
    samples: Array.isArray(samples)
      ? (samples as unknown[]).flatMap((row) => parseQuestion(row) ?? [])
      : [],
  };
}

/** The facts of this build. Server components only: it reads a build-time env var. */
export function landingFacts(): LandingFacts {
  return parseLandingFacts(process.env.LANDING_FACTS);
}
