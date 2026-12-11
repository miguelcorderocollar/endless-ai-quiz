import type { HistoryPoint, Population } from "./api";
import { createPersistedStore } from "./persistedStore";

/**
 * The stats snapshot that makes the profile instant on revisit: the two
 * queries the chart tabs are built from, painted on the first frame while the
 * live queries revalidate behind them. The result types come from `api.ts`, so
 * a field added server-side breaks this file at typecheck time.
 */
function sanitizeHistory(value: unknown): HistoryPoint[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.flatMap((entry): HistoryPoint[] =>
    typeof entry === "object" &&
    entry !== null &&
    typeof (entry as { t?: unknown }).t === "number" &&
    typeof (entry as { r?: unknown }).r === "number"
      ? [{ t: (entry as HistoryPoint).t, r: (entry as HistoryPoint).r }]
      : [],
  );
  return out.length > 0 ? out : null;
}

function sanitizePopulation(value: unknown): Population | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.count !== "number" || !Array.isArray(raw.buckets)) return null;
  const buckets = raw.buckets.filter((b): b is number => typeof b === "number");
  if (buckets.length === 0) return null;
  return {
    count: raw.count,
    median: typeof raw.median === "number" ? raw.median : null,
    buckets,
    percentile: typeof raw.percentile === "number" ? raw.percentile : null,
    capped: raw.capped === true,
  };
}

export const historyStore = createPersistedStore<HistoryPoint[] | null>({
  key: "endless-ai:stats-history:v1",
  empty: null,
  sanitize: sanitizeHistory,
});

export const populationStore = createPersistedStore<Population | null>({
  key: "endless-ai:stats-population:v1",
  empty: null,
  sanitize: sanitizePopulation,
});

export const readHistory = historyStore.get;
export const readPopulation = populationStore.get;
export const writePopulation = populationStore.set;

export function writeHistory(points: HistoryPoint[]): void {
  if (points.length > 0) historyStore.set(points);
}

/** Subscribes to both, for the profile's chart tabs. */
export function subscribeStats(listener: () => void): () => void {
  const offs = [historyStore, populationStore].map((s) => s.subscribe(listener));
  return () => offs.forEach((off) => off());
}

/** Awaited once by the root layout, next to the other hydrates. */
export async function hydrateStatsCaches(): Promise<void> {
  await Promise.all([historyStore.hydrate(), populationStore.hydrate()]);
}

/** On sign-out: the history belongs to whoever just signed out, and a guest must never see it. */
export function clearStatsCaches(): void {
  historyStore.clear();
  populationStore.clear();
}
