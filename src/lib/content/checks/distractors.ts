import type { Question } from "../../questions/schema";
import { type Finding, error } from "../finding";

// A bare quantity is what gives a question away when three of its options are prose.
const QUANTITY = /^\s*\d[\d,.]*\s*(million|billion|trillion|thousand|percent|%)?\s*$/i;

/** Rule 3: options that differ in shape let the player eliminate without knowing. */
export function checkDistractors(q: Question): Finding[] {
  const quantities = q.options.filter((o) => QUANTITY.test(o)).length;
  if (quantities > 0 && quantities !== q.options.length) {
    return [
      error(
        q.id,
        "mixed-option-types",
        "one or more options are bare quantities while the rest are prose, so the player can eliminate by shape",
      ),
    ];
  }
  return [];
}
