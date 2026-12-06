import { grade } from "../quiz/core";
import type { LoadedBank } from "./fallback";
import type { Question } from "./schema";

export type PickResult = {
  /** The question with its answer, explanation and source filled in. */
  question: Question;
  correct: boolean;
};

/**
 * The bank row a drawn question reads the same as: same id, text and options
 * (count and order), or null. The bank is published separately from the draw
 * and a returning player's copy can lag it, so a match is what makes a question
 * gradable here.
 */
function matchingRow(question: Question, bank: LoadedBank | null) {
  const row = bank?.rows.find((r) => r.id === question.id);
  if (
    !row ||
    row.text !== question.text ||
    row.options.length !== question.options.length ||
    row.options.some((option, i) => option !== question.options[i])
  ) {
    return null;
  }
  return row;
}

/**
 * Grades a pick on the device, synchronously (#91, architecture invariant 5).
 *
 * A question that already carries its answer (every question the web draws from
 * the bank does) is graded as it stands. An answer-free one (`answer === ""`) is
 * matched to its row in the versioned bank (`/bank.json`, #105) and graded with
 * the shared core's `grade(row, picked)`, which resolves the answer from the
 * row's `answerKey`.
 * Nothing here awaits or touches the network, so the verdict can render in the
 * same tick as the click.
 *
 * Throws when the pick is not an option, or when an answer-free question has no
 * identical row in the bank; `Quiz` then offers to skip it. The server still
 * re-grades on submit.
 */
export function gradePick(
  question: Question,
  picked: string,
  bank: LoadedBank | null,
): PickResult {
  if (!question.options.includes(picked)) throw new Error("Invalid option");
  if (question.answer) return { question, correct: grade(question, picked).correct };

  const row = matchingRow(question, bank);
  const local = bank?.questions.find((q) => q.id === question.id);
  if (!row || !local) throw new Error("Question unavailable");
  return { question: local, correct: grade(row, picked).correct };
}
