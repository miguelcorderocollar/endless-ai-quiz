import * as Haptics from "expo-haptics";
import { useConvexAuth } from "convex/react";
import { useCallback, useMemo, useReducer } from "react";

import { presentOptions } from "@shared/lib/quiz/core";
import {
  pickedCorrect,
  sessionReducer,
  type SessionState,
} from "@shared/lib/quiz/session";
import type { Question } from "@shared/lib/questions/schema";

import { convexClient } from "./backend";
import { progressStore } from "./progress";
import { recordAnswer } from "./recordAnswer";
import { usePersistedStore } from "./usePersistedStore";

/**
 * The native adapter around the core's play session (`src/lib/quiz/session.ts`),
 * the counterpart of the web's `src/lib/web/usePlaySession.ts`. The reducer
 * decides every transition; this hook supplies what it may not touch itself:
 * `Math.random`, the progress store and a haptic tick. What a pick does beyond
 * the reveal (progress, outbox, reconcile) is `recordAnswer`.
 *
 * `initial` is the run's first state (`startRun`), fixed at mount; `bank` is
 * what the run may draw and stays put, so an answer mid-run never reshuffles
 * what is left. `recordAnswer` gets `isAuthenticated` and refuses the client for a guest
 * (#222).
 */
export function usePlaySession({
  bank,
  categories,
  initial,
}: {
  bank: readonly Question[];
  categories: ReadonlySet<string>;
  initial: SessionState;
}) {
  const progress = usePersistedStore(progressStore);
  const [state, dispatch] = useReducer(sessionReducer, initial);
  const { isAuthenticated } = useConvexAuth();
  const client = convexClient();

  // The order the options are shown in (#54), fixed by the seed for this
  // presentation. Display only: every pick is graded by its text.
  const { current, seed } = state;
  const shown = useMemo(() => presentOptions(current, seed).options, [current, seed]);

  const answer = useCallback(
    (option: string) => {
      // False when the state does not take the pick (already revealed).
      if (!recordAnswer({ state, option, isAuthenticated, client })) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {
        /* haptics are a nicety, and a device without a vibrator rejects */
      });
      dispatch({ type: "answer", option });
    },
    [client, isAuthenticated, state],
  );

  const next = useCallback(() => {
    dispatch({
      type: "next",
      bank,
      categories,
      rating: progress.rating,
      random: Math.random,
    });
  }, [bank, categories, progress.rating]);

  return { state, shown, correct: pickedCorrect(state), answer, next };
}
