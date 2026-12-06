import type { Question } from "../../questions/schema";
import type { Finding } from "../finding";
import { checkDuplicateQuestions, checkLengthBias, checkPositionBalance } from "./corpus";
import { checkDistractors } from "./distractors";
import { checkShape } from "./shape";
import { checkVolatility } from "./volatility";

/**
 * Every check that needs no network, in report order: per-question findings
 * first (question by question), then the corpus-level ones.
 */
export function staticFindings(questions: Question[]): Finding[] {
  return [
    ...questions.flatMap((q) => [...checkShape(q), ...checkDistractors(q), ...checkVolatility(q)]),
    ...checkDuplicateQuestions(questions),
    ...checkPositionBalance(questions),
    ...checkLengthBias(questions),
  ];
}
