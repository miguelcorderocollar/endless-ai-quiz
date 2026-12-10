"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { categoryLabel } from "@/lib/questions/categories";
import type { Question } from "@/lib/questions/schema";
import { STARTING_ELO, displayRating, scoreAnswer } from "@/lib/quiz/elo";
import { Button, SIGNAL_FILL } from "../Button";

const LETTERS = ["A", "B", "C", "D"] as const;
const ASK_MS = 1900;
const REVEAL_MS = 2600;
const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeReduced(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** The second question of a round is the one the demo gets wrong, so Elo is seen to fall too. */
function demoPick(question: Question, index: number): string {
  if (index % 3 !== 1) return question.answer;
  return question.options.find((option) => option !== question.answer) ?? question.answer;
}

/**
 * An attract mode for direction C: the quiz playing itself. Real questions
 * from the bank, picked and revealed on a loop, with the Elo moving by the
 * shared `scoreAnswer`. It is a demonstration, so it is hidden from assistive
 * tech and described in one sentence instead; a pause button stops it (and,
 * through `data-motion`, the marquee), and reduced motion never starts it.
 */
export function AttractLoop({ questions }: { questions: Question[] }) {
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState({ step: 0, revealed: false });
  const still = reduced || paused;

  useEffect(() => {
    if (still || questions.length === 0) return;
    const timer = setTimeout(
      () =>
        setTick((t) =>
          t.revealed
            ? { step: (t.step + 1) % questions.length, revealed: false }
            : { step: t.step, revealed: true },
        ),
      tick.revealed ? REVEAL_MS : ASK_MS,
    );
    return () => clearTimeout(timer);
  }, [still, tick, questions.length]);

  // Reduced motion shows one finished answer and stays there.
  const step = reduced ? 0 : tick.step;
  const revealed = reduced || tick.revealed;
  const question = questions[step];
  if (!question) return null;

  let rating = STARTING_ELO;
  for (let i = 0; i <= step; i++) {
    const q = questions[i]!;
    if (i < step || revealed) {
      rating = scoreAnswer(rating, q.difficulty, demoPick(q, i) === q.answer).rating;
    }
  }
  const picked = demoPick(question, step);
  const correct = picked === question.answer;

  return (
    <div data-motion={still ? "paused" : "running"}>
      <p className="sr-only">
        A demonstration of the quiz playing itself: a question, four options, the verdict and an
        Elo rating that rises with a right answer and falls with a wrong one.
      </p>
      <div
        aria-hidden="true"
        className="attract-card border border-ink-line bg-ink-raised p-5 text-left sm:p-7"
      >
        <div className="flex items-baseline justify-between gap-4">
          <span className="label text-muted">{categoryLabel(question.category)}</span>
          <span className="label text-muted">
            elo{" "}
            <span
              key={displayRating(rating)}
              className={`rise ml-1 inline-block font-mono text-base ${
                revealed ? (correct ? "text-signal" : "text-fail") : "text-paper"
              }`}
            >
              {displayRating(rating)}
            </span>
          </span>
        </div>
        <div key={question.id} className="rise">
          <p className="mt-3 min-h-[4.5rem] font-display text-[1.6rem] leading-[1.2] text-balance sm:text-3xl">
            {question.text}
          </p>
          <ul className="mt-5 flex flex-col gap-2">
            {question.options.map((option, index) => {
              let tone = "border-ink-line text-paper";
              if (revealed && option === question.answer) tone = SIGNAL_FILL;
              else if (revealed && option === picked) tone = "border-fail bg-fail text-ink";
              else if (revealed) tone = "border-ink-line text-muted";
              return (
                <li
                  key={option}
                  className={`flex items-start gap-4 border px-4 py-3 transition-colors duration-200 ${tone}`}
                >
                  <span className="label mt-0.5 w-4 shrink-0 opacity-60">{LETTERS[index]}</span>
                  <span className="text-[0.95rem] leading-snug">{option}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {reduced ? null : (
        <Button
          variant="secondary"
          className="mt-3"
          aria-pressed={paused}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? "resume the demo" : "pause the demo"}
        </Button>
      )}
    </div>
  );
}
