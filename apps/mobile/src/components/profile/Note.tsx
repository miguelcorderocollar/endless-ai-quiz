import { StyleSheet, Text, type TextProps } from "react-native";

import { colors, fonts } from "@/theme";

/** A muted paragraph under a heading, as the web's profile note. */
export function Note(props: TextProps) {
  return <Text {...props} style={[styles.note, props.style]} />;
}

const styles = StyleSheet.create({
  note: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    marginTop: 16,
    maxWidth: 420,
  },
});
