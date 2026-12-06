import { PREFIX_BY_KEY } from "../../questions/categories";
import { type Question, lengthViolations } from "../../questions/schema";
import { type Finding, error } from "../finding";
import { normalize } from "../text";

const FILLER = ["all of the above", "none of the above", "all of these", "none of these"];

/** Rules 1 to 4 for one question: length caps, answer integrity, id prefix, option hygiene. */
export function checkShape(q: Question): Finding[] {
  const out: Finding[] = [];

  for (const message of lengthViolations(q)) out.push(error(q.id, "too-long", message));

  const optionSet = new Set(q.options.map(normalize));
  if (optionSet.size !== q.options.length) {
    out.push(error(q.id, "duplicate-option", "two options are identical once normalized"));
  }

  const matches = q.options.filter((o) => o === q.answer).length;
  if (matches !== 1) {
    out.push(
      error(
        q.id,
        "answer-integrity",
        `answer must match exactly one option, matched ${matches}. Copy the option string character for character.`,
      ),
    );
  }

  const prefix = q.id.split("-")[0];
  if (prefix !== PREFIX_BY_KEY[q.category]) {
    out.push(
      error(
        q.id,
        "id-prefix",
        `id prefix "${prefix}" does not match category "${q.category}" (expected "${PREFIX_BY_KEY[q.category]}")`,
      ),
    );
  }

  for (const option of q.options) {
    const lower = option.toLowerCase();
    for (const phrase of FILLER) {
      if (lower.includes(phrase)) {
        out.push(error(q.id, "filler-option", `option contains filler phrase "${phrase}"`));
      }
    }
  }

  const sorted = [...q.options].map(normalize).sort();
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i]!;
      const b = sorted[j]!;
      if (a.length > 4 && (a.includes(b) || b.includes(a))) {
        out.push(error(q.id, "superstring-option", `"${a}" and "${b}" are too similar to be options`));
      }
    }
  }
  return out;
}
