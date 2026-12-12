import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from "react-native";

import { colors, label } from "@/theme";

/** The filled signal button of the quiz: "next" and the end-state actions. */
export function ActionButton({
  text,
  onPress,
  accessibilityLabel,
  style,
}: {
  text: string;
  onPress: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [styles.next, style, pressed && styles.nextPressed]}
    >
      <Text style={styles.nextLabel}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  next: {
    backgroundColor: colors.signal,
    borderWidth: 1,
    borderColor: colors.signal,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  nextPressed: { backgroundColor: colors.paper, borderColor: colors.paper },
  nextLabel: { ...label, color: colors.ink },
});
