import type { CategoryKey } from "../questions/categories";

/**
 * Per-category accuracy, the shared arithmetic behind the bars on the
 * categories screen.
 *
 * `answers.myStats` has carried `byCategory` since the rollup landed (#34), and
 * the web app drew a bar per row — but the arithmetic was inline in the page,
 * so the native app would have had to restate it to match. Here it is once.
 *
 * The `null` is load-bearing: a category you have never answered is not a zero,
 * it is unknown, and the two render differently (a dash against an empty bar).
 * Collapsing them would claim you are bad at something you have not tried.
 */

type CategoryCount = { category: string; answered: number; correct: number };

type CategoryAccuracy = {
  answered: number;
  correct: number;
  /** 0-100, or null when nothing has been answered in this category. */
  pct: number | null;
};

/** Keyed by category, so a screen can look up all fourteen in one pass. */
export function accuracyByCategory(
  rows: readonly CategoryCount[] | null | undefined,
): Map<CategoryKey, CategoryAccuracy> {
  const out = new Map<CategoryKey, CategoryAccuracy>();
  for (const row of rows ?? []) {
    out.set(row.category as CategoryKey, {
      answered: row.answered,
      correct: row.correct,
      pct: row.answered > 0 ? Math.round((row.correct / row.answered) * 100) : null,
    });
  }
  return out;
}

/**
 * The same rows, built on the device (#116): question counts per category from
 * the bank, accuracy from the recent-answer ring. The web is guest-only, so this
 * is what the categories screen shows; it covers the last `RECENT_CAP` answers,
 * not a lifetime rollup.
 */
export function localCategoryRows(
  bank: readonly { id: string; category: string }[],
  recent: readonly { id: string; correct: boolean }[],
): { counts: { category: string; count: number }[]; accuracy: CategoryCount[] } {
  const categoryOf = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const q of bank) {
    categoryOf.set(q.id, q.category);
    counts.set(q.category, (counts.get(q.category) ?? 0) + 1);
  }
  const acc = new Map<string, CategoryCount>();
  for (const r of recent) {
    const category = categoryOf.get(r.id);
    if (!category) continue;
    const row = acc.get(category) ?? { category, answered: 0, correct: 0 };
    row.answered += 1;
    if (r.correct) row.correct += 1;
    acc.set(category, row);
  }
  return {
    counts: [...counts].map(([category, count]) => ({ category, count })),
    accuracy: [...acc.values()],
  };
}
