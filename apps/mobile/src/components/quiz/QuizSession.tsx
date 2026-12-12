import { ScrollView, StyleSheet, Text, View } from "react-native";

import { Rise, staggerDelay } from "@/components/rise";
import { usePlaySession } from "@/lib/usePlaySession";
import { grade } from "@shared/lib/quiz/core";
import type { Run } from "@/lib/playRun";
import type { CategoryKey } from "@shared/lib/questions/categories";
import { sourceHref, sourceLabel } from "@shared/lib/questions/source";
import { colors, fonts } from "@/theme";

import { Exhausted } from "./QuizEndStates";
import { QuizOption } from "./QuizOption";
import { QuizReveal } from "./QuizReveal";

const LETTERS = ["A", "B", "C", "D"] as const;

/** One run's question, options and reveal. The reducer and the pick live in `usePlaySession`. */
export function QuizSession({
  playable,
  categories,
  initial,
  reduceMotion,
}: {
  playable: Run["playable"];
  categories: ReadonlySet<CategoryKey>;
  initial: NonNullable<Run["state"]>;
  reduceMotion: boolean;
}) {
  const { state, shown, correct, answer, next } = usePlaySession({
    bank: playable,
    categories,
    initial,
  });
  if (state.exhausted) return <Exhausted />;

  const { current, phase, picked } = state;
  const href = sourceHref(current.source);
  const sourceText = sourceLabel(current.source);
  const motion = !reduceMotion;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.body}
      showsVerticalScrollIndicator={false}
    >
      <Rise enabled={motion}>
        <Text style={styles.question}>{current.text}</Text>
      </Rise>

      <View style={styles.options}>
        {shown.map((option, index) => (
          <Rise key={option} delay={staggerDelay(index)} enabled={motion}>
            <QuizOption
              letter={LETTERS[index]!}
              label={option}
              picked={picked === option}
              answer={grade(current, option).correct}
              revealed={phase === "revealed"}
              disabled={phase === "revealed"}
              onPress={() => answer(option)}
            />
          </Rise>
        ))}
      </View>

      {phase === "revealed" ? (
        <QuizReveal
          key={`reveal-${current.id}`}
          motion={motion}
          correct={correct}
          explanation={current.explanation}
          href={href}
          sourceText={sourceText}
          onNext={next}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  body: { flexGrow: 1, paddingTop: 12, paddingBottom: 32 },
  question: {
    fontFamily: fonts.display,
    fontSize: 30,
    lineHeight: 37,
    color: colors.paper,
    marginTop: 12,
  },
  options: { marginTop: 32, gap: 8 },
});
