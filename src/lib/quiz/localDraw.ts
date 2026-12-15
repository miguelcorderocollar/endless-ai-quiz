/**
 * What the web may play, decided in one place (#67): the local bank, minus the
 * done list, inside the category filter. Online, offline, first visit and
 * return visit all call this with the bank they loaded, so there is no second
 * path that could replay a finished question or play stale content.
 *
 * Pure: the bank, the done list and the filter are arguments. Where they come
 * from (the versioned `bank.json`, the web stores in `src/lib/web`) is the caller's business.
 */
import type { Question } from "../questions/schema";
import { filterBank } from "./core";

type PlayableOptions = {
  /** Ids answered correctly. A guest's local list, plus the server's for a signed-in player. */
  done: Iterable<string>;
  /** Empty means every category. */
  categories: ReadonlySet<string>;
  /**
   * One id to keep in play even when done: the question the player is looking
   * at. Answering it right adds it to the done list, and the screen they leave
   * and come back to (profile, then back) must still be there, not swapped.
   */
  keepId?: string | null;
};

/**
 * The questions a run may draw from. A finished question stays out until
 * nothing else is left, which `Quiz` reports as the bank being complete: the
 * done list is never relaxed to "refill" a run, so a correct answer is never
 * asked again.
 */
export function playableBank(
  bank: readonly Question[],
  { done, categories, keepId = null }: PlayableOptions,
): Question[] {
  const seen = new Set(done);
  if (keepId !== null) seen.delete(keepId);
  return filterBank(bank, { seen, categories });
}

/**
 * Whether the bank holds any question at all inside `categories`, done or not.
 * It tells the two empty draws apart: no playable question because every one in
 * the filter is done (complete), or because the filter matches none (an empty
 * category). Decided from the bank rather than the done list, which can sit in
 * other categories or on the server.
 */
export function bankHasQuestions(
  bank: readonly Question[],
  categories: ReadonlySet<string>,
): boolean {
  return filterBank(bank, { seen: new Set(), categories }).length > 0;
}

/**
 * Whether the bank outside a category filter still holds a question that is
 * not done (#68). It tells a spent filter ("this category is done, play the
 * rest") from a spent bank ("everything is done"). False without a filter:
 * there is no outside.
 */
export function restLeftOutside(
  bank: readonly Question[],
  categories: ReadonlySet<string>,
  done: readonly string[],
): boolean {
  if (categories.size === 0) return false;
  return playableBank(bank, { done, categories: new Set() }).some(
    (q) => !categories.has(q.category),
  );
}
