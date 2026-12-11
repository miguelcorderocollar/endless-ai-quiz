import { firstQuestion, presentationSeed } from "@shared/lib/quiz/core";
import { bankHasQuestions, playableBank } from "@shared/lib/quiz/localDraw";
import { start, type SessionState } from "@shared/lib/quiz/session";
import type { Question } from "@shared/lib/questions/schema";

/**
 * How a run starts on the device (#106): the bundled bank, minus the done list,
 * inside the category filter, drawn through the shared core. It is the app half
 * of what the web's `PlayQuiz` does, and the same functions: `playableBank`
 * decides what may be played, `firstQuestion` opens on a uniform pick, as the web does, and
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
    /**
     * Ids answered correctly, from the device's list. A signed-in player's list is
     * replaced by the server's only after reconcile (`account.ts`), so a run that
     * opens before that is fixed from the device list.
     */
    done: Iterable<string>;
    /** Empty means every category. */
    categories: ReadonlySet<string>;
    random: () => number;
  },
): Run {
  const playable = playableBank(bank, {
    done: opts.done,
    categories: opts.categories,
  });
  const first = firstQuestion(playable, opts.random);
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
