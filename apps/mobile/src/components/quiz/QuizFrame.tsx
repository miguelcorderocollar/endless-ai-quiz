import { StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Masthead } from "@/components/Masthead";
import { BOTTOM_INSET, colors, GUTTER } from "@/theme";

/** The quiz screen's chrome: safe area, gutter and the masthead with the rating. */
export function QuizFrame({
  rating,
  children,
}: {
  rating: number;
  children: React.ReactNode;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.frame}>
        <Masthead rating={rating} />
        {children}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ink },
  frame: { flex: 1, paddingHorizontal: GUTTER, paddingBottom: BOTTOM_INSET },
});
