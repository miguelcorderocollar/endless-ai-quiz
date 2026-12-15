import type { Ref } from "react";

import { sourceHref, sourceLabel } from "@/lib/questions/source";
import type { Question } from "@/lib/questions/schema";
import { formatDelta } from "@/lib/firstRun";
import type { EloChange } from "@/lib/web/usePlaySession";
import { Button } from "./Button";

/** Under the options after a pick: the verdict, the explanation, Next and Learn. */
export function Reveal({
  question,
  correct,
  eloChange,
  onNext,
  nextRef,
}: {
  question: Question;
  correct: boolean;
  /** Set only on the reveal that explains Elo (a new player's first answer). */
  eloChange: EloChange | null;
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

      {eloChange?.explain ? (
        <div className="mt-4" data-testid="elo-explainer">
          {/* A change that rounds to zero is not worth a number: "±0" beside
              "harder questions move it more" reads as a bug. */}
          {eloChange.delta !== 0 ? (
            <p className="label mb-1 text-paper">
              elo <span className="ml-1.5 font-mono text-sm">{formatDelta(eloChange.delta)}</span>
            </p>
          ) : null}
          <p className="text-sm leading-snug text-muted">
            Your Elo rating. Everyone starts at 1000; harder questions move it more.
          </p>
        </div>
      ) : null}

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
