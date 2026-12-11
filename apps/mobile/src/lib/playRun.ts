import { nextQuestion, presentationSeed } from "@shared/lib/quiz/core";
import { bankHasQuestions, playableBank } from "@shared/lib/quiz/localDraw";
import { start, type SessionState } from "@shared/lib/quiz/session";
import type { Question } from "@shared/lib/questions/schema";

/**
 * How a run starts on the device (#106): the bundled bank, minus the done list,
 * inside the category filter, drawn through the shared core. It is the app half
 * of what the web's `PlayQuiz` does, and the same functions: `playableBank`
 * decides what may be played, `nextQuestion` Elo-matches the first card, and
 * `src/lib/quiz/session.ts` owns every step after it. Nothing here touches
 * Convex or storage, so a run starts the same with no connection at all.
 */
export type Run =
  | {
      status: "playing";
      /** Everything the run may draw. Fixed for the run, like the web's. */
      playable: Question[];
      state: SessionState;
    }
  | {
      /** The filter matches questions and every one is done. */
      status: "complete";
      playable: [];
      state: null;
    }
  | {
      /** The filter matches no question at all. */
      status: "empty";
      playable: [];
      state: null;
    };

export function startRun(
  bank: readonly Question[],
  opts: {
    /** Ids answered correctly: the device's list, or the server's once signed in. */
    done: Iterable<string>;
    /** Empty means every category. */
    categories: ReadonlySet<string>;
    rating: number;
    random: () => number;
  },
): Run {
  const playable = playableBank(bank, {
    done: opts.done,
    categories: opts.categories,
  });
  // `playable` is already inside the filter, so the draw takes no categories.
  const first = nextQuestion(
    playable,
    { seen: new Set(), categories: new Set(), rating: opts.rating },
    opts.random,
  );
  if (first === null) {
    // Decided from the bank, not the done list, which may sit in other categories.
    return bankHasQuestions(bank, opts.categories)
      ? { status: "complete", playable: [], state: null }
      : { status: "empty", playable: [], state: null };
  }
  return {
    status: "playing",
    playable,
    state: start(first, presentationSeed(opts.random)),
  };
}
