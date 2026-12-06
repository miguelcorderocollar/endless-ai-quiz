import { useEffect, type RefObject } from "react";

import type { Phase } from "@/lib/quiz/session";

/**
 * Keyboard-first play (#26): 1-4/A-D answer, arrows move between options,
 * Enter/Space/→ advance, ? opens Learn. Mouse flow untouched. Guards:
 * modifiers held, editable targets, and natively activatable focused elements
 * (their default activation already fires — handling them too would
 * double-advance). Proven end to end by the keyboard cases in `e2e/quiz.spec.ts`.
 */
export function useQuizKeyboard({
  phase,
  shown,
  optionRefs,
  onAnswer,
  onNext,
  learnHref,
}: {
  phase: Phase;
  /** The options in display order: key 1/A picks `shown[0]`. */
  shown: readonly string[];
  optionRefs: RefObject<(HTMLButtonElement | null)[]>;
  onAnswer: (option: string) => void;
  onNext: () => void;
  /** The Learn source of the question on screen, if it has one. */
  learnHref: string | null;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (phase === "question") {
        const digit = ["1", "2", "3", "4"].indexOf(event.key);
        const letter = ["a", "b", "c", "d"].indexOf(event.key.toLowerCase());
        const index = digit !== -1 ? digit : letter;
        if (index !== -1 && index < shown.length) {
          event.preventDefault();
          onAnswer(shown[index]!);
          return;
        }
        // Arrow navigation between options; focus + Enter/Space answers via
        // native button activation. Wraps around; starts at an end when
        // focus is elsewhere.
        const dir =
          event.key === "ArrowDown" || event.key === "ArrowRight"
            ? 1
            : event.key === "ArrowUp" || event.key === "ArrowLeft"
              ? -1
              : 0;
        if (dir !== 0) {
          const buttons = optionRefs.current.filter(
            (el): el is HTMLButtonElement => el !== null,
          );
          if (buttons.length > 0) {
            event.preventDefault();
            const focused = buttons.indexOf(document.activeElement as HTMLButtonElement);
            const next =
              focused === -1
                ? dir > 0
                  ? 0
                  : buttons.length - 1
                : (focused + dir + buttons.length) % buttons.length;
            buttons[next]!.focus({ preventScroll: true });
          }
        }
        return;
      }
      if (event.key === "Enter" || event.key === " " || event.key === "ArrowRight") {
        if (target && (target.tagName === "BUTTON" || target.tagName === "A")) return;
        event.preventDefault();
        onNext();
        return;
      }
      // ? opens the Learn source when the question has one.
      if (event.key === "?" && learnHref) {
        event.preventDefault();
        window.open(learnHref, "_blank", "noopener,noreferrer");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, shown, optionRefs, onAnswer, onNext, learnHref]);
}
