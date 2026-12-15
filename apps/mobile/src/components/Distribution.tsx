import { displayRating } from "@shared/lib/quiz/elo";
import { StyleSheet, Text, View } from "react-native";

import { bucketForRating, histogramAxisLabels } from "@shared/lib/quiz/histogram";
import { colors, fonts, label } from "@/theme";

import { PANEL_HEIGHT } from "./plot";

export function Distribution({
  buckets,
  count,
  median,
  percentile,
  rating,
  width,
}: {
  buckets: number[];
  count: number;
  median: number | null;
  percentile: number | null;
  rating: number | null;
  /** Measured by the caller, so both plots share one max height. */
  width: number;
}) {
  if (count === 0) {
    return (
      <Text style={styles.blank}>
        No rated players yet — play and you set the curve.
      </Text>
    );
  }
  const max = Math.max(...buckets, 1);
  const marker = rating !== null ? bucketForRating(rating) : null;
  // The web lays the bars out with `gap-[3px]`; this is the same thing written
  // out. `marginRight` on every bar overshoots by one gap — the last bar needs
  // none — so the gap lives on the container instead and each bar keeps only
  // its share of the width.
  const barWidth = Math.max(
    1,
    (width - 3 * (buckets.length - 1)) / buckets.length,
  );

  return (
    // Fixed height, with the histogram taking the remainder: whatever the axis
    // and caption need, the bars absorb the rest. So the panel is the same
    // height as the chart's no matter how the caption wraps.
    <View style={styles.panel}>
      <View style={styles.histogram}>
        {buckets.map((b, i) => (
          <View
            key={i}
            style={{
              width: barWidth,
              height: `${Math.max(2, (b / max) * 100)}%`,
              backgroundColor:
                marker === i ? colors.signal : "rgba(242,239,233,0.7)",
            }}
          />
        ))}
      </View>
      <View style={[styles.axis, { width }]}>
        {/* From the real bin edges (#68), so each label sits on its edge. */}
        {histogramAxisLabels().map((edge) => (
          <Text key={edge} style={styles.axisLabel}>
            {edge}
          </Text>
        ))}
      </View>
      <Text style={styles.caption}>
        {percentile !== null && rating !== null ? (
          <>
            This is the rating distribution of {count} players
            {median !== null ? ` (median ${displayRating(median)})` : ""}. You at {displayRating(rating)} are
            better than <Text style={styles.signal}>{percentile}%</Text> of
            them.
          </>
        ) : (
          <>
            Rating distribution of {count} players
            {median !== null ? `, median ${displayRating(median)}` : ""}. Sign in to see where
            you land on it.
          </>
        )}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  blank: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    maxWidth: 380,
  },
  panel: { height: PANEL_HEIGHT },
  histogram: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: 3 },
  axis: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
  },
  axisLabel: { ...label, color: colors.muted },
  caption: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    marginTop: 16,
    maxWidth: 480,
  },
  signal: { color: colors.signal },
});
