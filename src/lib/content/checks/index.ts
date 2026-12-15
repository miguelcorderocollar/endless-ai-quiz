import type { Question } from "../../questions/schema";
import type { Finding } from "../finding";
import { checkDuplicateIds, checkDuplicateQuestions, checkLengthBias, previewLengthBias } from "./corpus";
import { checkDistractors } from "./distractors";
import { checkIdCeiling } from "./idCeiling";
import { checkShape } from "./shape";
import { checkVolatility } from "./volatility";

/**
 * Every check that needs no network, in report order: per-question findings
 * first (question by question), then the corpus-level ones. Identity checks
 * (ids, repeated text) look at every status; the answer-length bias is judged
 * on what ships (`published`) and previewed on `published` + `review`. The id
 * ceiling counts every status, because a draft's id is issued too.
 */
export function staticFindings(questions: Question[], now: Date = new Date()): Finding[] {
  const published = questions.filter((q) => q.status === "published");
  const review = questions.filter((q) => q.status === "review");
  return [
    ...questions.flatMap((q) => [...checkShape(q), ...checkDistractors(q), ...checkVolatility(q, now)]),
    ...checkDuplicateIds(questions),
    ...checkIdCeiling(questions),
    ...checkDuplicateQuestions(questions),
    ...checkLengthBias(published),
    ...previewLengthBias(published, review),
  ];
}
