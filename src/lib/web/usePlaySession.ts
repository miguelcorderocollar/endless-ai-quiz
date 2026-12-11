import { useCallback, useEffect, useMemo, useReducer, useSyncExternalStore } from "react";

import type { Question } from "../questions/schema";
import { presentOptions } from "../quiz/core";
import { rememberSeed, seedFor } from "../quiz/presentation";
import {
  filterKey,
  pickedCorrect,
  progressAfter,
  restore,
  sessionReducer,
} from "../quiz/session";
import {
  getProgressServerSnapshot,
  getProgressSnapshot,
  hydrateProgress,
  readProgress,
  subscribeProgress,
  updateProgress,
} from "../progress";
import { quizSession } from "./session";

/** Session storage, or null where it is blocked: the order then holds per render path only. */
function sessionStore() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * The web's adapter around the core's play session (`src/lib/quiz/session.ts`).
 * The reducer decides every transition; this hook supplies what it may not
 * touch itself: `Math.random` and the clock, the presentation seed kept in
 * sessionStorage (#54), the local progress store, and `quizSession`, which
 * lets client-side navigation back to `/` resume the same screen.
 *
 * Client-only: the initial state reads sessionStorage through `seedFor`, which
 * is fine because `Quiz` only renders behind `"use client"` after mount.
 */
export function usePlaySession({
  bank,
  initial,
  categories,
}: {
  /** Everything the run may draw: the local bank minus the done list (`playableBank`). */
  bank: Question[];
  initial: Question;
  /** Fun-mode filter (#12): the stream stays inside these. Answers still move the local Elo. */
  categories: ReadonlySet<Question["category"]>;
}) {
  const progress = useSyncExternalStore(
    subscribeProgress,
    getProgressSnapshot,
    getProgressServerSnapshot,
  );
  const key = filterKey(categories);
  // Resumes the saved session when it still applies, else starts on `initial`.
  const [state, dispatch] = useReducer(sessionReducer, null, () =>
    restore(quizSession.current, bank, key, {
      categories,
      initial,
      seedOf: (id) => seedFor(id, Math.random, sessionStore()),
    }),
  );

  useEffect(() => {
    hydrateProgress();
  }, []);

  // The live spot, kept for a return visit, and the seed of the question on
  // screen, kept for a reload. Written from the committed state only, so a
  // discarded render can never leave a seed behind for a question not shown.
  useEffect(() => {
    quizSession.current = { filterKey: key, state };
    rememberSeed(state.current.id, state.seed, sessionStore());
  }, [key, state]);

  // The order the options are shown in (#54), fixed by the seed for this
  // presentation. Display only: every pick is graded by its text. Keys and
  // buttons both read this, never `current.options`.
  const { current, seed } = state;
  const shown = useMemo(() => presentOptions(current, seed).options, [current, seed]);

  const answer = useCallback(
    (option: string) => {
      // Graded on the device (#91): the verdict renders in the same tick as the
      // click, with no request and no "checking" state. Local only: the web is
      // guest-only and sends no answer anywhere (#116).
      const updated = progressAfter(state, option, readProgress(), Date.now());
      if (updated === null) return;
      dispatch({ type: "answer", option });
      updateProgress(updated);
    },
    [state],
  );

  const next = useCallback(() => {
    dispatch({ type: "next", bank, categories, rating: progress.rating, random: Math.random });
  }, [bank, categories, progress.rating]);

  return { state, shown, correct: pickedCorrect(state), progress, answer, next };
}
