import * as WebBrowser from "expo-web-browser";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Rise } from "@/components/rise";
import { colors, fonts, label } from "@/theme";

import { ActionButton } from "./ActionButton";

export function QuizReveal({
  motion,
  correct,
  explanation,
  href,
  sourceText,
  onNext,
}: {
  motion: boolean;
  correct: boolean;
  explanation: string;
  href: string | null;
  sourceText: string | null;
  onNext: () => void;
}) {
  return (
    <Rise enabled={motion}>
      <View style={styles.reveal}>
        <Text
          style={[
            label,
            styles.verdict,
            correct ? styles.verdictRight : styles.verdictWrong,
          ]}
        >
          {correct ? "correct" : "not quite"}
        </Text>
        <Text style={styles.explanation}>{explanation}</Text>

        <View style={styles.revealActions}>
          <ActionButton
            text="next"
            accessibilityLabel="Next question"
            onPress={onNext}
          />

          {href && sourceText ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Learn more about ${sourceText}`}
              onPress={() => void WebBrowser.openBrowserAsync(href)}
              style={({ pressed }) => [
                styles.learn,
                pressed && styles.learnPressed,
              ]}
            >
              <Text style={styles.learnLabel}>learn →</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </Rise>
  );
}

const styles = StyleSheet.create({
  reveal: {
    marginTop: 28,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.inkLine,
    paddingTop: 20,
  },
  verdict: { color: colors.signal },
  verdictRight: { color: colors.signal },
  verdictWrong: { color: colors.fail },
  explanation: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 24,
    color: "rgba(242,239,233,0.85)",
    marginTop: 12,
  },
  revealActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 20,
    marginTop: 20,
  },
  learn: { paddingVertical: 10 },
  learnPressed: { opacity: 0.6 },
  learnLabel: { ...label, color: colors.muted },
});
