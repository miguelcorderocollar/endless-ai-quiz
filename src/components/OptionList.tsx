import type { RefObject } from "react";

import { grade } from "@/lib/quiz/core";
import type { Question } from "@/lib/questions/schema";
import { SIGNAL_FILL } from "./Button";

const LETTERS = ["A", "B", "C", "D"] as const;

/**
 * The four options in their presented order (#54), each with its letter and
 * key. Before the reveal they take a pick; after it they show the verdict: the
 * right answer filled, a wrong pick in the fail colour, the rest dimmed.
 */
export function OptionList({
  question,
  shown,
  picked,
  revealed,
  onPick,
  optionRefs,
}: {
  question: Question;
  /** The options in display order; letters and keys follow this, not `question.options`. */
  shown: readonly string[];
  picked: string | null;
  revealed: boolean;
  onPick: (option: string) => void;
  /** The option buttons, for arrow-key focus (`useQuizKeyboard`). */
  optionRefs: RefObject<(HTMLButtonElement | null)[]>;
}) {
  return (
    <ul className="stagger mt-8 flex flex-col gap-2">
      {shown.map((option, index) => {
        const letter = LETTERS[index]!;
        const isPicked = picked === option;
        const isAnswer = grade(question, option).correct;

        let tone = "border-ink-line text-paper hover:border-paper/50 hover:bg-paper/[0.04]";
        if (revealed && isAnswer) tone = SIGNAL_FILL;
        else if (revealed && isPicked) tone = "border-fail bg-fail text-ink";
        else if (revealed) tone = "border-ink-line text-muted";

        return (
          <li key={option}>
            <button
              ref={(el) => {
                optionRefs.current[index] = el;
              }}
              type="button"
              disabled={revealed}
              onClick={() => onPick(option)}
              aria-keyshortcuts={`${letter.toLowerCase()} ${index + 1}`}
              className={`group flex w-full items-start gap-4 border px-4 py-3.5 text-left transition-colors duration-150 ${tone} ${
                revealed ? "cursor-default" : "cursor-pointer"
              }`}
            >
              <kbd
                title={`press ${letter} or ${index + 1}`}
                className="label mt-0.5 w-4 shrink-0 font-normal opacity-60"
              >
                {letter}
              </kbd>
              <span className="text-[0.95rem] leading-snug">{option}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
