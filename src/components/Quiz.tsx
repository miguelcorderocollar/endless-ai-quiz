"use client";

import { useEffect, useRef } from "react";

import { questionStep } from "@/lib/design/tokens";
import { sourceHref } from "@/lib/questions/source";
import type { Question } from "@/lib/questions/schema";
import { usePlaySession } from "@/lib/web/usePlaySession";
import { FirstRunIntro } from "./FirstRunIntro";
import { InstallBanner } from "./InstallPrompt";
import { Masthead } from "./Masthead";
import { OptionList } from "./OptionList";
import { Reveal } from "./Reveal";
import { SpentFrame } from "./SpentFrame";
import { UpdatePrompt } from "./UpdatePrompt";
import { useQuizKeyboard } from "./useQuizKeyboard";

/**
 * The question's size by its length (#148), on a phone and from `sm` up.
 * Written out so Tailwind sees every class.
 */
const QUESTION_CLASS = {
  lg: "text-question-lg sm:text-question-wide-lg",
  md: "text-question-md sm:text-question-wide-md",
  sm: "text-question-sm sm:text-question-wide-sm",
} as const;

/**
 * The quiz screen. The play session (draw, pick, reveal, next, resume after a
 * client-side navigation) is the core's reducer behind `usePlaySession`; this
 * component only lays it out and wires the keyboard and focus.
 */
export function Quiz({
  bank,
  fullBank,
  initial,
  categories,
  onPlayEverything,
}: {
  /** Everything the run may draw: the local bank minus the done list (`playableBank`). */
  bank: Question[];
  /** The whole loaded bank, so a spent run can tell a done filter from a done bank (#68). */
  fullBank: readonly Question[];
  initial: Question;
  /** Fun-mode filter (#12): the stream stays inside these. Answers still move the local Elo. */
  categories: Set<Question["category"]>;
  /** Clears a spent filter and plays the whole bank (#68). */
  onPlayEverything: () => void;
}) {
  const { state, shown, correct, progress, eloChange, answer, next } = usePlaySession({
    bank,
    initial,
    categories,
  });
  const { current, phase, picked, exhausted } = state;
  const nextRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Move focus to Next on reveal so Tab+Enter works; preventScroll avoids
  // yanking the viewport on long explanations.
  useEffect(() => {
    if (phase === "revealed") nextRef.current?.focus({ preventScroll: true });
  }, [phase, current]);

  useQuizKeyboard({
    phase,
    shown,
    optionRefs,
    onAnswer: answer,
    onNext: next,
    learnHref: sourceHref(current.source),
  });

  const revealed = phase === "revealed";
  const step = questionStep(current.text.length);

  return (
    <div className="frame-x frame-t mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
      <Masthead progress={progress} />

      {exhausted ? (
        <>
          <SpentFrame
            className="pt-6"
            bank={fullBank}
            categories={categories}
            done={progress.completed}
            onPlayEverything={onPlayEverything}
          />
          <div className="frame-b">
            <InstallBanner />
            <UpdatePrompt />
          </div>
        </>
      ) : (
        // Before a pick the screen ends in the usual bottom inset; after it, in
        // the action bar, which brings its own (`Reveal`).
        <main className={`flex flex-1 flex-col pt-5 sm:pt-8 ${revealed ? "" : "frame-b"}`}>
          {progress.answered === 0 ? <FirstRunIntro /> : null}
          <h1
            key={current.id}
            data-step={step}
            className={`rise font-display text-balance ${QUESTION_CLASS[step]}`}
          >
            {current.text}
          </h1>

          <OptionList
            question={current}
            shown={shown}
            picked={picked}
            revealed={revealed}
            onPick={answer}
            optionRefs={optionRefs}
          />

          {/* Above the bar, so the bar stays the last thing on the screen. */}
          <InstallBanner />
          <UpdatePrompt />

          {revealed ? (
            <Reveal
              key={`reveal-${current.id}`}
              question={current}
              correct={correct}
              eloChange={eloChange}
              onNext={next}
              nextRef={nextRef}
            />
          ) : null}
        </main>
      )}
    </div>
  );
}
