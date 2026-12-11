import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SyncStatus } from "@/components/SyncStatus";
import { BOTTOM_INSET, colors, GUTTER, label } from "@/theme";

/**
 * The chrome the profile and the categories screens share: safe area, gutter, a
 * bar with the sync status and the way back, and a scrolling body.
 *
 * No title on the bar. The screen is announced by the route and its own content,
 * so a title is clutter, not orientation; the bar keeps the two things that do
 * something. `overlay` renders after the frame, for popups.
 */
export function ScreenFrame({
  onClose,
  overlay,
  children,
}: {
  onClose: () => void;
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.frame}>
        <View style={styles.bar}>
          <View style={styles.barRight}>
            <SyncStatus />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to the quiz"
              onPress={onClose}
              hitSlop={12}
            >
              <Text style={styles.close}>close</Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      </View>
      {overlay}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ink },
  frame: { flex: 1, paddingHorizontal: GUTTER, paddingBottom: BOTTOM_INSET },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.inkLine,
  },
  barRight: { flexDirection: "row", alignItems: "center", gap: 16 },
  close: { ...label, color: colors.muted },
  body: { paddingTop: 24, paddingBottom: 32 },
});
