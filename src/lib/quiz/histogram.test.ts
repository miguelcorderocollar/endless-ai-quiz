import { describe, expect, it } from "vitest";

import {
  bucketForRating,
  HISTOGRAM_BINS,
  histogramAxisLabels,
  histogramEdges,
} from "./histogram";

describe("histogram axis (#68)", () => {
  it("has one more edge than bins, evenly spaced", () => {
    const edges = histogramEdges();
    expect(edges).toHaveLength(HISTOGRAM_BINS + 1);
    const widths = edges.slice(1).map((edge, i) => edge - edges[i]!);
    expect(new Set(widths).size).toBe(1);
  });

  it("labels the outer edges and the middle edge, not hand-picked numbers", () => {
    const edges = histogramEdges();
    const [low, mid, high] = histogramAxisLabels();
    expect(low).toBe(edges[0]);
    expect(high).toBe(edges.at(-1));
    expect(mid).toBe((low + high) / 2);
    expect([low, mid, high]).toEqual([600, 1400, 2200]);
  });

  it("puts a rating on each label edge into the bin that starts there", () => {
    const [low, mid, high] = histogramAxisLabels();
    expect(bucketForRating(low)).toBe(0);
    expect(bucketForRating(mid)).toBe(HISTOGRAM_BINS / 2);
    // The top edge closes the last bin rather than opening a new one.
    expect(bucketForRating(high)).toBe(HISTOGRAM_BINS - 1);
  });
});
