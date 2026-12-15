/**
 * Remembers the seed behind the question on screen (#54), so the option order
 * survives a reload, not just a re-render. `presentOptions(question, seed)` is
 * deterministic; this only decides which seed a question gets and keeps it.
 *
 * Session scoped on purpose. A reload or a trip to the profile and back keeps
 * the order; a new tab or a later visit draws a fresh one, which is what stops
 * the right answer from sitting in the same slot on every replay. One slot,
 * keyed by question id: within a run a question is never shown twice, so the id
 * changing is what retires the old seed. A new run in the same tab that happens
 * to open on that same question reuses its order, which is harmless.
 *
 * The storage is injected like `random` is in the core, so this stays testable
 * and nothing here reads a global.
 */
import { presentationSeed } from "./core";

export const PRESENTATION_KEY = "endless-ai:presented:v1";

export type SeedStore = Pick<Storage, "getItem" | "setItem">;

type Stored = { id: string; seed: number };

function read(store: SeedStore): Stored | null {
  try {
    const raw = store.getItem(PRESENTATION_KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === "object" && value !== null &&
      typeof (value as Stored).id === "string" &&
      Number.isInteger((value as Stored).seed)
    ) {
      return value as Stored;
    }
  } catch {
    /* unreadable counts as absent */
  }
  return null;
}

/**
 * The seed for `questionId`: the stored one if the stored question is the same,
 * otherwise a fresh one (which replaces it). Without storage (private mode,
 * server render) it still returns a seed, just not a remembered one.
 */
export function seedFor(
  questionId: string,
  random: () => number,
  store: SeedStore | null,
): number {
  if (store !== null) {
    const saved = read(store);
    if (saved !== null && saved.id === questionId) return saved.seed;
  }
  const seed = presentationSeed(random);
  rememberSeed(questionId, seed, store);
  return seed;
}

/**
 * Keeps `seed` as the one for `questionId`, replacing whatever was stored. The
 * play session draws a fresh seed with each new question; this is how a reload
 * finds it again through `seedFor`.
 */
export function rememberSeed(questionId: string, seed: number, store: SeedStore | null): void {
  try {
    store?.setItem(PRESENTATION_KEY, JSON.stringify({ id: questionId, seed }));
  } catch {
    /* quota or blocked storage: the order holds for this render path only */
  }
}
