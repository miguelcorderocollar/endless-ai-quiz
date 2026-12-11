import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useMemo, useReducer, useState, useSyncExternalStore } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useConvexAuth } from "convex/react";
import { answer as answerRef } from "@/lib/api";
import { currentHandle } from "@/lib/account";
import { drainAndReconcile } from "@/lib/drainReconcile";
import { Masthead } from "@/components/Masthead";
import { Rise, staggerDelay, usePrefersReducedMotion } from "@/components/rise";
import { asCategoryKeys } from "@/lib/bank";
import { convexClient } from "@/lib/backend";
import { localBank } from "@/lib/localBank";
import { enqueueAnswer, newEventId } from "@/lib/outbox";
import { startRun, type Run } from "@/lib/playRun";
import {
  EMPTY_PROGRESS,
  getFilter,
  getProgress,
  hasHydrated,
  subscribeProgress,
  updateProgress,
} from "@/lib/progress";
import { grade, presentOptions } from "@shared/lib/quiz/core";
import {
  filterKey as filterKeyOf,
  pickedCorrect,
  progressAfter,
  sessionReducer,
  type SessionState,
} from "@shared/lib/quiz/session";
import type { CategoryKey } from "@shared/lib/questions/categories";
import { sourceHref, sourceLabel } from "@shared/lib/questions/source";
import { BOTTOM_INSET, colors, fonts, GUTTER, label } from "@/theme";

const LETTERS = ["A", "B", "C", "D"] as const;

/**
 * The quiz plays from the bundled bank and nothing else (#106, architecture
 * section 2): no Convex draw, no top-up, no wait. The layout holds the splash
 * until progress and the bank are hydrated, so the first question is drawn in
 * the first render, offline or not. Signed in, a pick still goes through the
 * outbox so the server re-grades it; only the draw is local.
 *
 * Keyed by the filter: a new category filter is a new run, like the web's.
 */
export default function QuizScreen() {
  const filter = useSyncExternalStore(subscribeProgress, getFilter, getFilter);
  return <Play key={filterKeyOf(filter)} filter={filter} />;
}

function Play({ filter }: { filter: string[] }) {
  const reduceMotion = usePrefersReducedMotion();
  const progress = useSyncExternalStore(
    subscribeProgress,
    hasHydrated() ? getProgress : () => EMPTY_PROGRESS,
    () => EMPTY_PROGRESS,
  );
  const categories = useMemo(
    () => new Set<CategoryKey>(asCategoryKeys(filter)),
    [filter],
  );

  // The run is fixed at mount: the done list and bank it started from stay put,
  // so an answer mid-run never reshuffles what is left. A bank that fails to
  // parse throws here and lands in the error panel below.
  const [startup] = useState<{ run: Run } | { error: string }>(() => {
    try {
      return {
        run: startRun(localBank(), {
          done: getProgress().completed,
          categories,
          rating: getProgress().rating,
          random: Math.random,
        }),
      };
    } catch (cause) {
      return {
        error: cause instanceof Error ? cause.message : "The bank would not load",
      };
    }
  });

  if ("error" in startup) {
    return <Frame rating={progress.rating}><ErrorPanel message={startup.error} onRetry={() => router.replace("/")} /></Frame>;
  }
  const { run } = startup;
  if (run.status === "playing") {
    return (
      <Frame rating={progress.rating}>
        <Session
          playable={run.playable}
          categories={categories}
          initial={run.state}
          reduceMotion={reduceMotion}
        />
      </Frame>
    );
  }
  return (
    <Frame rating={progress.rating}>
      {run.status === "complete" ? <Exhausted /> : <EmptyFilter />}
    </Frame>
  );
}

function Frame({ rating, children }: { rating: number; children: React.ReactNode }) {
  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.frame}>
        <Masthead rating={rating} />
        {children}
      </View>
    </SafeAreaView>
  );
}

function Session({
  playable,
  categories,
  initial,
  reduceMotion,
}: {
  playable: Run["playable"];
  categories: ReadonlySet<CategoryKey>;
  initial: SessionState;
  reduceMotion: boolean;
}) {
  const progress = useSyncExternalStore(subscribeProgress, getProgress, () => EMPTY_PROGRESS);
  const [state, dispatch] = useReducer(sessionReducer, initial);
  const client = convexClient();
  const { isAuthenticated } = useConvexAuth();

  const answer = useCallback(
    (option: string) => {
      // Graded on the device, instantly (invariant 5). Null when the state
      // does not take the pick (already revealed), so a double tap scores once.
      const updated = progressAfter(state, option, progress, Date.now());
      if (updated === null) return;

      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {
        /* haptics are a nicety, and a device without a vibrator rejects */
      });

      dispatch({ type: "answer", option });
      // No local streak: the server owns it, and the web leaves it alone for
      // the same reason (`applyAnswer` does not touch it either).
      updateProgress(updated);

      // Signed in: the server is truth for Elo and re-grades every pick
      // (invariant 4). Every answer goes through the outbox, live ones too: a
      // failed mutation is indistinguishable from one whose response was lost,
      // and only the exact `eventId` dedupe tells them apart on replay.
      // A guest stays local-only.
      if (isAuthenticated && client) {
        const account = currentHandle();
        enqueueAnswer({
          eventId: newEventId(),
          questionId: state.current.id,
          picked: option,
          account,
          at: Date.now(),
        });
        void drainAndReconcile(
          (args) => client.mutation(answerRef, args),
          account,
        );
      }
    },
    [client, isAuthenticated, progress, state],
  );

  const advance = useCallback(() => {
    dispatch({
      type: "next",
      bank: playable,
      categories,
      rating: progress.rating,
      random: Math.random,
    });
  }, [categories, playable, progress.rating]);

  const { current, phase, picked } = state;
  const shownOptions = useMemo(
    () => presentOptions(current, state.seed).options,
    [current, state.seed],
  );
  if (state.exhausted) return <Exhausted />;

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
        {shownOptions.map((option, index) => (
          <Rise key={option} delay={staggerDelay(index)} enabled={motion}>
            <Option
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
        <Reveal
          key={`reveal-${current.id}`}
          motion={motion}
          correct={pickedCorrect(state)}
          explanation={current.explanation}
          href={href}
          sourceText={sourceText}
          onNext={advance}
        />
      ) : null}
    </ScrollView>
  );
}

function Option({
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

function Reveal({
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next question"
            onPress={onNext}
            style={({ pressed }) => [
              styles.next,
              pressed && styles.nextPressed,
            ]}
          >
            <Text style={styles.nextLabel}>next</Text>
          </Pressable>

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

function Exhausted() {
  return (
    <View style={styles.body}>
      <Text style={[label, styles.kicker]}>bank complete</Text>
      <Text style={styles.title}>Every question, answered right</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push("/profile")}
        style={({ pressed }) => [
          styles.next,
          styles.exhaustedAction,
          pressed && styles.nextPressed,
        ]}
      >
        <Text style={styles.nextLabel}>see your done list</Text>
      </Pressable>
    </View>
  );
}

function EmptyFilter() {
  return (
    <View style={styles.body}>
      <Text style={[label, styles.kicker]}>empty bank</Text>
      <Text style={styles.title}>Nothing in these categories yet</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push("/categories")}
        style={({ pressed }) => [
          styles.next,
          styles.exhaustedAction,
          pressed && styles.nextPressed,
        ]}
      >
        <Text style={styles.nextLabel}>pick other categories</Text>
      </Pressable>
    </View>
  );
}

function ErrorPanel({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.body}>
      <Text style={[label, styles.kicker]}>couldn't start</Text>
      <Text style={styles.title}>The question bank would not load</Text>
      <Text style={styles.copy}>{message}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [
          styles.next,
          styles.exhaustedAction,
          pressed && styles.nextPressed,
        ]}
      >
        <Text style={styles.nextLabel}>try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ink },
  frame: { flex: 1, paddingHorizontal: GUTTER, paddingBottom: BOTTOM_INSET },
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
    ...label,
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
  next: {
    backgroundColor: colors.signal,
    borderWidth: 1,
    borderColor: colors.signal,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  nextPressed: { backgroundColor: colors.paper, borderColor: colors.paper },
  nextLabel: { ...label, color: colors.ink },
  learn: { paddingVertical: 10 },
  learnPressed: { opacity: 0.6 },
  learnLabel: { ...label, color: colors.muted },

  kicker: { color: colors.muted },
  title: {
    fontFamily: fonts.display,
    fontSize: 30,
    color: colors.paper,
    marginTop: 12,
  },
  copy: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 23,
    color: colors.muted,
    marginTop: 16,
  },
  exhaustedAction: { alignSelf: "flex-start", marginTop: 32 },
});
