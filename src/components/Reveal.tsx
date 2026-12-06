import type { Ref } from "react";

import { sourceHref, sourceLabel } from "@/lib/questions/schema";
import type { Question } from "@/lib/questions/schema";
import { Button } from "./Button";

/** Under the options after a pick: the verdict, the explanation, Next and Learn. */
export function Reveal({
  question,
  correct,
  onNext,
  nextRef,
}: {
  question: Question;
  correct: boolean;
  onNext: () => void;
  /** Focused on reveal, so Tab+Enter and Enter alone both move on. */
  nextRef: Ref<HTMLButtonElement>;
}) {
  const href = sourceHref(question.source);
  const label = sourceLabel(question.source);

  return (
    <div className="rise mt-7 border-t border-ink-line pt-5">
      <p data-testid="verdict" className="label text-signal">{correct ? "correct" : "not quite"}</p>
      <p className="mt-3 text-[0.95rem] leading-relaxed text-paper/85">{question.explanation}</p>

      <div className="mt-5 flex flex-wrap items-center gap-5">
        <Button
          ref={nextRef}
          size="md"
          onClick={onNext}
          aria-keyshortcuts="Enter ArrowRight"
          title="press Enter or →"
        >
          next <span aria-hidden="true" className="opacity-60">⏎</span>
        </Button>

        {href && label ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-keyshortcuts="?"
            title="press ? to open"
            className="label group inline-flex items-center gap-2 text-muted transition-colors hover:text-signal"
          >
            learn
            <span className="transition-transform group-hover:translate-x-0.5">→</span>
          </a>
        ) : null}
      </div>
    </div>
  );
}
