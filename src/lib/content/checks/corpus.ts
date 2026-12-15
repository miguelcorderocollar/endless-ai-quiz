import type { Question } from "../../questions/schema";
import { type Finding, error, warn } from "../finding";
import { textHash } from "../text";

/**
 * Ids are the stable key `questions:sync` upserts on, so two rows sharing one
 * would silently overwrite each other on publish (#72). The finding carries the
 * id itself so `review` can flag the question.
 */
export function checkDuplicateIds(questions: Question[]): Finding[] {
  const counts = new Map<string, number>();
  for (const q of questions) counts.set(q.id, (counts.get(q.id) ?? 0) + 1);
  return [...counts]
    .filter(([, count]) => count > 1)
    .map(([id, count]) =>
      error(id, "duplicate-id", `id appears ${count} times; ids must be unique across every file and status, or publish overwrites one row with another`),
    );
}

/** Rule 7: the same question text, once normalized, appearing more than once. */
export function checkDuplicateQuestions(questions: Question[]): Finding[] {
  const counts = new Map<string, number>();
  for (const q of questions) {
    const hash = textHash(q.text);
    counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }
  const out: Finding[] = [];
  for (const [hash, count] of counts) {
    if (count > 1) {
      out.push(error("corpus", "duplicate-question", `question text appears ${count} times (${hash.slice(0, 8)})`));
    }
  }
  return out;
}

/** How much longer the correct answer is than a wrong option, on average. `null` when the set is too small to mean anything. */
function lengthRatio(questions: Question[]): number | null {
  const correct: number[] = [];
  const other: number[] = [];
  for (const q of questions) {
    const others = q.options.filter((o) => o !== q.answer);
    if (others.length === 0) continue;
    correct.push(q.answer.length);
    for (const o of others) other.push(o.length);
  }
  if (correct.length < 20) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  return mean(correct) / Math.max(1, mean(other));
}

const LENGTH_BIAS_LIMIT = 1.25;

/**
 * Rule 3, corpus level: a correct answer that is systematically longer gives
 * itself away. An error, over what ships: callers pass the published questions.
 * Drafts do not count here, because a draft can still be fixed.
 */
export function checkLengthBias(published: Question[]): Finding[] {
  const ratio = lengthRatio(published);
  if (ratio === null || ratio <= LENGTH_BIAS_LIMIT) return [];
  return [
    error(
      "corpus",
      "answer-length",
      `the correct answer averages ${ratio.toFixed(2)}x the length of a wrong option, so length gives the answer away`,
    ),
  ];
}

/**
 * The same check as a preview of the next publish: published plus `review`
 * questions, as a warning, and only when the published set alone passes (when
 * it does not, `checkLengthBias` already reports an error).
 */
export function previewLengthBias(published: Question[], review: Question[]): Finding[] {
  const now = lengthRatio(published);
  if (now !== null && now > LENGTH_BIAS_LIMIT) return [];
  const next = lengthRatio([...published, ...review]);
  if (next === null || next <= LENGTH_BIAS_LIMIT) return [];
  return [
    warn(
      "corpus",
      "answer-length-preview",
      `with the ${review.length} question(s) in review, the correct answer would average ${next.toFixed(2)}x the length of a wrong option; fix the lengths before they are published`,
    ),
  ];
}
