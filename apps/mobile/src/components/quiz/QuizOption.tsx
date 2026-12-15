import {
  Pressable,
  StyleSheet,
  Text,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { colors, fonts, label as labelStyle } from "@/theme";

export function QuizOption({
  letter,
  label,
  picked,
  answer,
  revealed,
  disabled,
  onPress,
}: {
  letter: string;
  label: string;
  picked: boolean;
  answer: boolean;
  revealed: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  // Same four tones as the web: idle is an outlined row in paper, the right
  // answer fills signal, a wrong pick fills fail, and everything else drops to
  // muted once revealed. Text flips to ink on the two filled states, which is
  // why the colour is picked per tone rather than set once on the container.
  let tone: ViewStyle = styles.optionIdle;
  let ink: TextStyle = styles.onInk;
  if (revealed && answer) {
    tone = styles.optionAnswer;
    ink = styles.onFill;
  } else if (revealed && picked) {
    tone = styles.optionWrong;
    ink = styles.onFill;
  } else if (revealed) {
    tone = styles.optionDim;
    ink = styles.onMuted;
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${letter}. ${label}`}
      accessibilityState={{ disabled, selected: picked }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        tone,
        pressed && !revealed && styles.optionPressed,
      ]}
    >
      <Text style={[styles.optionLetter, ink]}>{letter}</Text>
      <Text style={[styles.optionLabel, ink]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  option: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  optionPressed: {
    backgroundColor: "rgba(242,239,233,0.04)",
    borderColor: "rgba(242,239,233,0.5)",
  },
  optionIdle: { borderColor: colors.inkLine },
  optionAnswer: { borderColor: colors.signal, backgroundColor: colors.signal },
  optionWrong: { borderColor: colors.fail, backgroundColor: colors.fail },
  optionDim: { borderColor: colors.inkLine },
  optionLetter: {
    ...labelStyle,
    width: 16,
    marginTop: 2,
    opacity: 0.6,
  },
  optionLabel: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    flex: 1,
  },
  onInk: { color: colors.paper },
  onFill: { color: colors.ink },
  onMuted: { color: colors.muted },
});
