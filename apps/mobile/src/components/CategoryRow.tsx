import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, fonts, label } from "@/theme";

/**
 * One category of the fun-mode filter: its name, bracketed question count, an
 * accuracy bar and the percentage. A dash is not a zero: `pct` is null for a
 * category never answered, and then there is no bar fill and no number.
 */
export function CategoryRow({
  name,
  count,
  pct,
  active,
  onToggle,
}: {
  name: string;
  /** Undefined until counted. */
  count: number | undefined;
  pct: number | null;
  active: boolean;
  onToggle: () => void;
}) {
  const empty = count === 0;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: active, disabled: empty }}
      accessibilityLabel={`${name}, ${count ?? "…"} questions${
        pct === null ? "" : `, ${pct}% correct`
      }`}
      disabled={empty}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.row,
        active && styles.rowActive,
        empty && styles.rowEmpty,
        pressed && !active && !empty && styles.rowPressed,
      ]}
    >
      <View style={styles.rowHead}>
        <Text style={[styles.rowLabel, active && styles.onFill]}>{name}</Text>
        <Text style={[label, active ? styles.countActive : styles.count]}>
          [{count ?? "…"}]
        </Text>
      </View>
      <View style={[styles.track, active && styles.trackActive]}>
        <View
          style={[
            styles.fill,
            active
              ? styles.fillActive
              : pct !== null && pct >= 50
                ? styles.fillGood
                : styles.fillBad,
            { width: `${pct ?? 0}%` },
          ]}
        />
      </View>
      <Text
        style={[
          label,
          styles.pct,
          active
            ? styles.onFill
            : pct !== null
              ? styles.pctKnown
              : styles.pctUnknown,
        ]}
      >
        {pct !== null ? `${pct}%` : "—"}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    borderWidth: 1,
    borderColor: colors.inkLine,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowActive: { borderColor: colors.signal, backgroundColor: colors.signal },
  rowPressed: {
    borderColor: "rgba(242,239,233,0.5)",
    backgroundColor: "rgba(242,239,233,0.04)",
  },
  rowEmpty: { opacity: 0.4 },
  rowHead: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
  },
  rowLabel: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 20,
    color: colors.paper,
    flexShrink: 1,
  },
  count: { color: "rgba(111,117,128,0.6)", marginLeft: 8 },
  countActive: { color: "rgba(10,11,13,0.6)" },
  // `h-1` on the web, between the label row and the percentage.
  track: { height: 1, backgroundColor: colors.inkLine, marginTop: 10 },
  trackActive: { backgroundColor: "rgba(10,11,13,0.2)" },
  fill: { height: 1 },
  fillActive: { backgroundColor: colors.ink },
  fillGood: { backgroundColor: colors.signal },
  fillBad: { backgroundColor: colors.fail },
  pct: { textAlign: "right", marginTop: 8 },
  pctKnown: { color: colors.paper },
  pctUnknown: { color: "rgba(111,117,128,0.4)" },
  onFill: { color: colors.ink },
});
