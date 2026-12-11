import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from "react-native";

import { colors, label } from "@/theme";

/** The filled signal button of the profile and categories screens: sign in, save, play. */
export function PrimaryButton({
  text,
  onPress,
  accessibilityLabel,
  disabled,
  style,
}: {
  text: string;
  onPress: () => void;
  accessibilityLabel: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={disabled === undefined ? undefined : { disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.primary, style, pressed && styles.primaryPressed]}
    >
      <Text style={styles.primaryLabel}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  primary: {
    alignSelf: "flex-start",
    backgroundColor: colors.signal,
    borderWidth: 1,
    borderColor: colors.signal,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  primaryPressed: { backgroundColor: colors.paper, borderColor: colors.paper },
  primaryLabel: { ...label, color: colors.ink },
});
