"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type Ref } from "react";

import { sourceHref, sourceLabel } from "@/lib/questions/source";
import type { Question } from "@/lib/questions/schema";
import { formatDelta } from "@/lib/firstRun";
import {
  getSettingsServerSnapshot,
  getSettingsSnapshot,
  subscribeSettings,
} from "@/lib/web/settings";
import type { EloChange } from "@/lib/web/usePlaySession";
import { Button } from "./Button";

/**
 * How far the page may move by itself to bring the start of the explanation
 * above the action bar. Enough for a first look; anything further would carry
 * the answer the player just picked off the screen.
 */
const PEEK_LIMIT = 120;
/** How much of the explanation the peek shows: about three lines. */
const PEEK = 66;

/**
 * After a pick (#148): the explanation and its Learn link under the options,
 * and the action bar with the verdict and Next.
 *
 * The bar is pinned to the bottom of the screen, so Next is in the same place
 * under the thumb for a one-line question and for one at every length cap,
 * with or without the explanation. The explanation is the part that scrolls.
 * It is a setting (`settings.explanations`, on by default): off, the bar
 * carries a "why" button that opens it for this question only.
 *
 * Rendered as siblings inside the quiz's `main`: the bar is `sticky`, which
 * only holds while its parent is the tall thing.
 */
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
  const settings = useSyncExternalStore(
    subscribeSettings,
    getSettingsSnapshot,
    getSettingsServerSnapshot,
  );
  // "why" opens this one explanation. The component is keyed by question, so
  // the next reveal starts closed again.
  const [opened, setOpened] = useState(false);
  const explained = settings.explanations || opened;

  const explanationRef = useRef<HTMLParagraphElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  // A short question leaves the explanation in view. A long one can end with
  // the options at the bar and the explanation entirely below it, with nothing
  // to say it is there, so bring its first lines up. Never far (PEEK_LIMIT).
  useEffect(() => {
    const text = explanationRef.current;
    const bar = barRef.current;
    if (!explained || !text || !bar) return;
    const want = Math.min(text.offsetHeight, PEEK);
    const hidden = text.getBoundingClientRect().top + want - bar.getBoundingClientRect().top;
    if (hidden <= 0 || hidden > PEEK_LIMIT) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: Math.ceil(hidden), behavior: calm ? "auto" : "smooth" });
  }, [explained]);

  return (
    <>
      {explained ? (
        <div className="rise mt-4 sm:mt-6">
          <p
            ref={explanationRef}
            id="explanation"
            data-testid="explanation"
            className="text-body text-paper/85"
          >
            {question.explanation}
          </p>
          {href && label ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-keyshortcuts="?"
              title="press ? to open"
              className="label hit group mt-3 inline-flex items-center gap-2 text-muted transition-colors hover:text-signal"
            >
              learn
              <span className="transition-transform group-hover:translate-x-0.5">→</span>
            </a>
          ) : null}
        </div>
      ) : null}

      {eloChange?.explain ? (
        <div className="mt-4" data-testid="elo-explainer">
          {/* A change that rounds to zero is not worth a number: "±0" beside
              "harder questions move it more" reads as a bug. */}
          {eloChange.delta !== 0 ? (
            <p className="label mb-1 text-paper">
              elo <span className="ml-1.5 text-body-sm tracking-normal">{formatDelta(eloChange.delta)}</span>
            </p>
          ) : null}
          <p className="text-body-sm text-muted">
            Your Elo rating. Everyone starts at 1000; harder questions move it more.
          </p>
        </div>
      ) : null}

      {/* Keeps the bar off the text when the page is exactly full. */}
      <div className="h-5 shrink-0" aria-hidden="true" />

      <div
        ref={barRef}
        data-testid="action-bar"
        className="arm bleed-x fade-above frame-b-bar sticky bottom-0 mt-auto border-t border-ink-line bg-ink pt-3 sm:mt-0"
      >
        <div className="flex items-center justify-between gap-4">
          <p data-testid="verdict" className={`label ${correct ? "text-signal" : "text-fail"}`}>
            {correct ? "correct" : "not quite"}
          </p>
          <div className="flex items-center gap-5">
            {settings.explanations ? null : (
              <Button
                variant="secondary"
                aria-expanded={opened}
                aria-controls="explanation"
                onClick={() => setOpened((open) => !open)}
              >
                {opened ? "hide" : "why"}
              </Button>
            )}
            <Button
              ref={nextRef}
              onClick={onNext}
              aria-keyshortcuts="Enter ArrowRight"
              title="press Enter or →"
              className="min-w-32"
            >
              next <span aria-hidden="true" className="opacity-60 pointer-coarse:hidden">⏎</span>
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
