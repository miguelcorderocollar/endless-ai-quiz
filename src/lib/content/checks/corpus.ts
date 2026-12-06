import type { Question } from "../../questions/schema";
import { type Finding, error } from "../finding";
import { textHash } from "../text";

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

/** Rule 3, corpus level: a correct answer that is systematically longer gives itself away. */
export function checkLengthBias(questions: Question[]): Finding[] {
  const correct: number[] = [];
  const other: number[] = [];
  for (const q of questions) {
    const others = q.options.filter((o) => o !== q.answer);
    if (others.length === 0) continue;
    correct.push(q.answer.length);
    for (const o of others) other.push(o.length);
  }
  if (correct.length < 20) return [];

  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const ratio = mean(correct) / Math.max(1, mean(other));
  if (ratio <= 1.25) return [];
  return [
    error(
      "corpus",
      "answer-length",
      `the correct answer averages ${ratio.toFixed(2)}x the length of a wrong option, so length gives the answer away`,
    ),
  ];
}

/** Rule 3, corpus level: no stored answer slot may hold more than 40% of the bank. */
export function checkPositionBalance(questions: Question[]): Finding[] {
  if (questions.length < 20) return [];
  const counts = [0, 0, 0, 0];
  for (const q of questions) {
    const index = q.options.indexOf(q.answer);
    if (index >= 0) counts[index] = (counts[index] ?? 0) + 1;
  }
  const out: Finding[] = [];
  for (let i = 0; i < 4; i++) {
    const share = counts[i]! / questions.length;
    if (share > 0.4) {
      out.push(
        error(
          "corpus",
          "answer-position",
          `the answer sits in slot ${"ABCD"[i]} ${(share * 100).toFixed(0)}% of the time, over the 40% limit`,
        ),
      );
    }
  }
  return out;
}
