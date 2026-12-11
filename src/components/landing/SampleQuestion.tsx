"use client";

import { useEffect, useRef, useState } from "react";

import { COPY } from "@/lib/landing/copy";
import { categoryLabel } from "@/lib/questions/categories";
import { sourceHref } from "@/lib/questions/source";
import type { Question } from "@/lib/questions/schema";
import { grade } from "@/lib/quiz/core";
import { STARTING_ELO, displayRating, scoreAnswer } from "@/lib/quiz/elo";
import { ButtonLink } from "../Button";
import { OptionList } from "../OptionList";

/**
 * One real question from the bank, playable in the landing hero. It is the
 * quiz's own `OptionList` and the shared `grade` and `scoreAnswer`, so what a
 * visitor tries here is what they get after the button: a pick, the verdict at
 * once, the reason, the source, and what the answer did to a starting Elo.
 * Nothing is stored; the real game starts fresh at `/`.
 */
export function SampleQuestion({ question }: { question: Question }) {
  const [picked, setPicked] = useState<string | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const moreRef = useRef<HTMLAnchorElement | null>(null);
  const revealed = picked !== null;
  const correct = revealed && grade(question, picked).correct;
  const after = displayRating(scoreAnswer(STARTING_ELO, question.difficulty, correct, 0).rating);
  const href = sourceHref(question.source);

  // The options disable on reveal, which would drop keyboard focus on the body.
  useEffect(() => {
    if (revealed) moreRef.current?.focus({ preventScroll: true });
  }, [revealed]);

  return (
    <section
      aria-label="a sample question"
      className="border border-ink-line bg-ink-raised p-5 sm:p-7"
    >
      <p className="label text-muted">
        {COPY.sample.kicker} · {categoryLabel(question.category)}
      </p>
      <h2 className="mt-3 font-display text-[1.6rem] leading-[1.2] text-balance sm:text-3xl">
        {question.text}
      </h2>

      <OptionList
        question={question}
        shown={question.options}
        picked={picked}
        revealed={revealed}
        onPick={setPicked}
        optionRefs={optionRefs}
      />

      <div aria-live="polite">
        {revealed ? (
          <div className="rise mt-6 border-t border-ink-line pt-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p data-testid="sample-verdict" className={`label ${correct ? "text-signal" : "text-fail"}`}>
                {correct ? COPY.sample.right : COPY.sample.wrong}
              </p>
              <p className="label text-muted">
                {COPY.sample.elo}{" "}
                <span className="font-mono text-paper">
                  {STARTING_ELO} → {after}
                </span>
              </p>
            </div>
            <p className="mt-3 text-[0.95rem] leading-relaxed text-paper/85">{question.explanation}</p>
            <div className="mt-5 flex flex-wrap items-center gap-5">
              <ButtonLink ref={moreRef} href="/" size="md">
                {COPY.sample.more} <span aria-hidden="true">→</span>
              </ButtonLink>
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="label text-muted transition-colors hover:text-signal"
                >
                  {COPY.sample.learn} <span aria-hidden="true">↗</span>
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
