import { StyleSheet, Text, View } from "react-native";

import { colors, label } from "@/theme";

/** A ruled section of the profile with its kicker: the Elo block, the done list. */
export function ProfileBlock({
  kicker,
  children,
}: {
  kicker: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.block}>
      <Text style={[label, styles.kicker]}>{kicker}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    marginTop: 32,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.inkLine,
    paddingTop: 24,
  },
  kicker: { color: colors.muted },
});
