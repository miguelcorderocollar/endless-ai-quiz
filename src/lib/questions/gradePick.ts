import { grade } from "../quiz/core";
import type { LoadedBank } from "./fallback";
import type { Question } from "./schema";

export type PickResult = {
  /** The question with its answer, explanation and source filled in. */
  question: Question;
  correct: boolean;
};

/**
 * Grades a pick on the device, synchronously (#91, architecture invariant 5).
 *
 * A question that already carries its answer (a cached full question, or one
 * from the bundled bank) is graded as it stands. A question drawn from the
 * answer-free Convex draw has `answer === ""`; it is matched to its row in the
 * versioned bank (`/bank.json`, #105) and graded with the shared core's
 * `grade(row, picked)`, which resolves the answer from the row's `answerKey`.
 * Nothing here awaits or touches the network, so the verdict can render in the
 * same tick as the click.
 *
 * Throws when the pick is not an option, or when the bank has no row for the
 * question or its row reads differently (a question corrected after this client
 * drew it). The caller offers a skip; the server's verdict still wins on submit.
 */
export function gradePick(
  question: Question,
  picked: string,
  bank: LoadedBank | null,
): PickResult {
  if (!question.options.includes(picked)) throw new Error("Invalid option");
  if (question.answer) return { question, correct: grade(question, picked).correct };

  const row = bank?.rows.find((r) => r.id === question.id);
  const local = bank?.questions.find((q) => q.id === question.id);
  // Text and options must match: the bank may be older than the draw.
  if (!row || !local || row.text !== question.text ||
      row.options.some((option, i) => option !== question.options[i])) {
    throw new Error("Question unavailable");
  }
  return { question: local, correct: grade(row, picked).correct };
}
