import { StyleSheet, View } from "react-native";

import { PANEL_HEIGHT } from "@/components/plot";
import { colors } from "@/theme";

import { Note } from "./Note";

/**
 * The chart and the distribution share one fixed visual height, the way the
 * web's `min-h-[340px]` tab panel does, so switching tabs never moves the done
 * list below.
 */
export function ChartSkeleton() {
  return (
    <View style={styles.skeletonFrame}>
      {[88, 64, 76, 42].map((w, i) => (
        <View key={i} style={[styles.skeletonBar, { width: `${w}%` }]} />
      ))}
      <View style={styles.skeletonMedian} />
    </View>
  );
}

export function DistributionSkeleton() {
  const bars = [
    34, 52, 44, 66, 58, 78, 70, 92, 84, 62, 48, 40, 30, 26, 20, 16, 12, 10, 8,
    6,
  ];
  return (
    // Same outer height as the real distribution, with the bars taking the
    // remainder: the skeleton stands in for the panel, so it must be the
    // panel's height or the swap-in shoves the done list down.
    <View style={styles.skeletonPanel}>
      <View style={styles.skeletonHistogram}>
        {bars.map((h, i) => (
          <View
            key={i}
            style={{
              height: `${h}%`,
              flex: 1,
              backgroundColor: "rgba(242,239,233,0.07)",
            }}
          />
        ))}
      </View>
      <Note>Loading the field…</Note>
    </View>
  );
}

const styles = StyleSheet.create({
  skeletonFrame: {
    height: PANEL_HEIGHT,
    borderWidth: 1,
    borderColor: colors.inkLine,
    padding: 16,
    justifyContent: "space-between",
  },
  skeletonBar: { height: 2, backgroundColor: "rgba(242,239,233,0.07)" },
  skeletonMedian: { height: 3, backgroundColor: "rgba(214,255,63,0.3)" },
  skeletonHistogram: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 3,
  },
  skeletonPanel: { height: PANEL_HEIGHT },
});
