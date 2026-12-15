import type { Question } from "../../questions/schema";
import { DONE_IDS_MAX } from "../../questions/limits";
import { type Finding, error, warn } from "../finding";

/** Warn once the issued ids pass this share of the ceiling, so there is time to act. */
export const ID_CEILING_WARN_SHARE = 0.8;

/**
 * How many ids have been issued, at most: per prefix, the highest number in
 * use. Ids are never reused (AGENTS.md), so a deleted `lab-0003` still counts
 * while `lab-0004` exists. A deleted highest id is invisible here, which is why
 * the check warns well before the ceiling.
 */
export function issuedIdBound(questions: readonly Pick<Question, "id">[]): number {
  const highest = new Map<string, number>();
  for (const { id } of questions) {
    const m = /^([a-z]{3})-(\d+)$/.exec(id);
    if (!m) continue;
    const [, prefix, n] = m as unknown as [string, string, string];
    highest.set(prefix, Math.max(highest.get(prefix) ?? 0, Number(n)));
  }
  let total = 0;
  for (const n of highest.values()) total += n;
  return total;
}

/**
 * A player's done list holds at most `DONE_IDS_MAX` ids (`userProgress`,
 * #108). Any id ever issued can be on it, so once the issued ids reach the
 * ceiling a long-time player's done list stops growing. Raise the ceiling (and
 * re-measure the 64 KB document test in `convex/rollups.test.ts`) or change the
 * done-list encoding before adding more questions.
 */
export function checkIdCeiling(questions: readonly Pick<Question, "id">[], ceiling = DONE_IDS_MAX): Finding[] {
  const bound = issuedIdBound(questions);
  if (bound >= ceiling) {
    return [error("corpus", "id-ceiling", `${bound} ids issued, at or past the done-list ceiling of ${ceiling} (DONE_IDS_MAX)`)];
  }
  if (bound >= ceiling * ID_CEILING_WARN_SHARE) {
    return [warn("corpus", "id-ceiling", `${bound} ids issued, ${Math.round((bound / ceiling) * 100)}% of the done-list ceiling of ${ceiling} (DONE_IDS_MAX)`)];
  }
  return [];
}
