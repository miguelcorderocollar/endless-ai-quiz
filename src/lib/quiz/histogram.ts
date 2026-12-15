/**
 * The rating histogram's geometry, shared by the server that builds it
 * (`convex/lib/reads.ts`, `convex/lib/rollups.ts`) and the native chart (`apps/mobile/src/components/Stats.tsx`).
 * The web chart went with #116; the read-only leaderboard (#127) will reuse this.
 *
 * Three numbers and two rules that used to be restated in all three places:
 * the histogram covers 600–2200 in 20 bins, a rating maps to a bin by
 * `(rating - MIN) / WIDTH`, and the Elo chart floors a flat series at a span of
 * 40 with gridlines at 15/40/65/90% of the span. The population query, the
 * marker math and the axis ticks all derive from these, so a change lands
 * everywhere or nowhere.
 *
 * The axis labels come from the same edges (#68). They used to be the
 * hand-written `800 / 1600 / 2400`, which matched no edge of a 600–2200 chart.
 */

const HISTOGRAM_MIN = 600;
const HISTOGRAM_MAX = 2200;
export const HISTOGRAM_BINS = 20;

/** Width of one bin in rating points. */
const HISTOGRAM_WIDTH = (HISTOGRAM_MAX - HISTOGRAM_MIN) / HISTOGRAM_BINS;

/** The `HISTOGRAM_BINS + 1` bin edges, from the low end to the high end. */
export function histogramEdges(): number[] {
  return Array.from(
    { length: HISTOGRAM_BINS + 1 },
    (_, i) => HISTOGRAM_MIN + i * HISTOGRAM_WIDTH,
  );
}

/**
 * The three values under the bars: the left edge, the middle edge and the
 * right edge. Laid out with `space-between`, each sits on the edge it names.
 */
export function histogramAxisLabels(): [number, number, number] {
  const edges = histogramEdges();
  return [edges[0]!, edges[Math.floor(HISTOGRAM_BINS / 2)]!, edges[HISTOGRAM_BINS]!];
}

/** Which bin a rating falls in, clamped to the histogram. */
export function bucketForRating(rating: number): number {
  return Math.min(
    HISTOGRAM_BINS - 1,
    Math.max(0, Math.floor((rating - HISTOGRAM_MIN) / HISTOGRAM_WIDTH)),
  );
}

/** The rating range `[low, high)` a bin covers. The inverse of `bucketForRating`. */
export function bucketRange(bin: number): [number, number] {
  return [HISTOGRAM_MIN + bin * HISTOGRAM_WIDTH, HISTOGRAM_MIN + (bin + 1) * HISTOGRAM_WIDTH];
}

/**
 * Minimum value span for the Elo-over-time chart. Without it a flat rating
 * gets a wildly magnified axis; with it a player who never moves still sees a
 * calm line.
 */
export const CHART_MIN_SPAN = 40;

/** Gridlines as fractions of the value span, weakest to strongest. */
export const GRID_FRACTIONS = [0.15, 0.4, 0.65, 0.9] as const;
