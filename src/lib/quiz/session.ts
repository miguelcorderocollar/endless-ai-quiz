/**
 * The play session (#178): the one state machine behind "show a question, take
 * a pick, reveal, move on". Written once here so the web and, later, the app
 * (Phase B, WP11) cannot disagree on a rule such as "after a reveal, Next draws
 * from the unseen bank or the run is exhausted" (architecture invariant 6).
 *
 * Pure like the rest of the core: no React, no storage, no clock, no
 * `Math.random`. A draw takes its `random` in the action and an answer takes
 * `now`, so a test replays any run exactly. What the session touches outside
 * itself (the presentation seed in sessionStorage, the progress store, the
 * module that survives client-side navigation) is the caller's adapter; on the
 * web that is `src/lib/web/usePlaySession.ts`.
 */
import type { Question } from "../questions/schema";
import { applyAnswer, grade, nextQuestion, presentationSeed } from "./core";
import type { SavedProgress } from "./progress";

/** Where a presentation is: waiting for a pick, or showing the verdict. */
export type Phase = "question" | "revealed";

export type SessionState = {
  /** The question on screen. Stays the last one shown once the run is exhausted. */
  current: Question;
  /** Ids shown this run, `current` included. Never drawn again. */
  seen: ReadonlySet<string>;
  phase: Phase;
  /** The option picked, by text. Null until the reveal. */
  picked: string | null;
  /** True once Next found nothing left to draw: the bank is complete. */
  exhausted: boolean;
  /** The seed `presentOptions` shuffles `current` with (#54). */
  seed: number;
};

/** What a draw needs from the run around the session. */
export type DrawEnv = {
  /** Everything the run may draw: on the web, `playableBank`. */
  bank: readonly Question[];
  /** Empty means every category. */
  categories: ReadonlySet<string>;
  /** Null draws uniformly. */
  rating: number | null;
  random: () => number;
};

/** A session saved across client-side navigation, keyed by the filter it ran under. */
export type SavedSession = { filterKey: string; state: SessionState };

export type SessionAction =
  | { type: "start"; question: Question; seed: number }
  | { type: "answer"; option: string }
  | ({ type: "next" } & DrawEnv)
  | { type: "restore"; state: SessionState };

/**
 * One key per category filter, whatever order it was picked in. A saved session
 * resumes only under the same key, so a new filter starts a new run.
 */
export function filterKey(categories: Iterable<string>): string {
  return [...categories].sort().join(",");
}

/** A fresh run opening on `question`, shown with `seed`. */
export function start(question: Question, seed: number): SessionState {
  return {
    current: question,
    seen: new Set([question.id]),
    phase: "question",
    picked: null,
    exhausted: false,
    seed,
  };
}

/** Whether `option` is a pick this state takes: one of the options, before the reveal. */
function accepts(state: SessionState, option: string): boolean {
  return state.phase === "question" && state.current.options.includes(option);
}

/**
 * The progress after picking `option`, or null when the state does not take the
 * pick (already revealed, or not one of the options). The caller writes it to its
 * store and dispatches `answer`; both read the same guard, so a pick is scored
 * exactly when it is shown.
 */
export function progressAfter(
  state: SessionState,
  option: string,
  progress: SavedProgress,
  now: number,
): SavedProgress | null {
  if (!accepts(state, option)) return null;
  const { correct } = grade(state.current, option);
  return applyAnswer(progress, { question: state.current, correct, now });
}

/** Whether the pick on screen was right. False before the reveal. */
export function pickedCorrect(state: SessionState): boolean {
  return state.picked !== null && grade(state.current, state.picked).correct;
}

/**
 * Brings a saved session back onto `bank`, or starts fresh on `initial`.
 *
 * It resumes only under the same filter and only while its question is still
 * in the bank and inside the filter; otherwise (first visit, reload, a new
 * filter, a question since removed) the run starts on `initial`. A revealed
 * screen whose pick is not one of the question's options cannot be labelled
 * honestly, so it comes back unanswered rather than with a wrong verdict.
 * The bank's copy of the question is used, never the saved one. `seedOf` gives
 * the presentation seed for the question it settles on.
 */
export function restore(
  saved: SavedSession | null,
  bank: readonly Question[],
  key: string,
  { categories, initial, seedOf }: {
    categories: ReadonlySet<string>;
    initial: Question;
    seedOf: (questionId: string) => number;
  },
): SessionState {
  const found =
    saved !== null && saved.filterKey === key
      ? bank.find((q) => q.id === saved.state.current.id) ?? null
      : null;
  if (saved === null || found === null || (categories.size > 0 && !categories.has(found.category))) {
    return start(initial, seedOf(initial.id));
  }
  const { state } = saved;
  const picked = state.picked !== null && found.options.includes(state.picked) ? state.picked : null;
  return {
    current: found,
    seen: new Set([...state.seen, found.id]),
    phase: state.phase === "revealed" && picked !== null ? "revealed" : "question",
    picked,
    exhausted: state.exhausted,
    seed: seedOf(found.id),
  };
}

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case "start":
      return start(action.question, action.seed);
    case "restore":
      return action.state;
    case "answer":
      if (!accepts(state, action.option)) return state;
      return { ...state, picked: action.option, phase: "revealed" };
    case "next": {
      const next = nextQuestion(
        action.bank,
        { seen: state.seen, categories: action.categories, rating: action.rating },
        action.random,
      );
      // The whole playable bank has been shown this run: it is complete. There
      // is nowhere else to draw from, online or offline (#67).
      if (next === null) return state.exhausted ? state : { ...state, exhausted: true };
      return {
        current: next,
        seen: new Set(state.seen).add(next.id),
        phase: "question",
        picked: null,
        exhausted: false,
        seed: presentationSeed(action.random),
      };
    }
  }
}
