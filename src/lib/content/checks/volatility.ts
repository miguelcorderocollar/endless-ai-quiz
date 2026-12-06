import type { Question } from "../../questions/schema";
import { type Finding, warn } from "../finding";

const VOLATILE = [
  "most recent",
  "currently",
  "right now",
  "today",
  "best model",
  "most capable",
  "state of the art",
  "state-of-the-art",
  "largest",
  "leading",
  "as of 20",
];

/** Facts that will rot: time-sensitive wording, or a recent year with nothing dated in the explanation. */
export function checkVolatility(q: Question): Finding[] {
  const out: Finding[] = [];
  const haystack = `${q.text} ${q.answer}`.toLowerCase();
  for (const phrase of VOLATILE) {
    if (haystack.includes(phrase)) {
      out.push(warn(q.id, "volatility", `looks time sensitive ("${phrase}"), this fact will rot`));
    }
  }
  if (/\b(2024|2025|2026)\b/.test(haystack) && !/\b(19|20)\d{2}\b/.test(q.explanation)) {
    out.push(warn(q.id, "recency", "question references a recent year, confirm it will stay true"));
  }
  return out;
}
