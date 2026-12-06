import type { Question } from "../../questions/schema";
import { type Finding, error, warn } from "../finding";
import { normalize } from "../text";

/** What a Wikipedia lead lookup gives back. Structural, so tests need no network. */
export type Page = { ok: true; intro: string } | { ok: false; reason: string };

const forms = (q: Question) => [q.answer, ...q.answerAliases].map(normalize).filter(Boolean);

/** A question with no source has to teach on its own, so a thin explanation is an error. */
export function checkNoSource(q: Question): Finding[] {
  if (q.source.kind !== "none" || q.explanation.length >= 60) return [];
  return [
    error(q.id, "ungrounded", "no source, so the explanation has to carry the whole thing on its own and is too short"),
  ];
}

/**
 * Checks the answer against the article's lead. `"miss"` means the lead does not
 * mention it, which is only a warning if the body does (`checkBody`).
 */
export function checkLead(q: Question, page: Page): Finding | "miss" | null {
  if (!page.ok) return error(q.id, "ungrounded", `wikipedia check failed, ${page.reason}`);
  const lead = normalize(page.intro);
  return forms(q).some((c) => lead.includes(c)) ? null : "miss";
}

/** Offline stand-in for `checkBody`: the full article is not read, so a lead miss is only flagged. */
export function offlineMiss(q: Question): Finding {
  return warn(q.id, "weak-grounding", "answer absent from cached lead; full article not checked (offline mode)");
}

/** Lead section misses are only a warning if the answer is somewhere in the article body. */
export async function checkBody(
  q: Question,
  fetchFullText: (title: string) => Promise<string | null | undefined>,
): Promise<Finding> {
  if (q.source.kind !== "wikipedia") throw new Error(`${q.id}: not a wikipedia source`);
  const { title } = q.source;
  const text = await fetchFullText(title);
  if (!text) return error(q.id, "ungrounded", `could not read the full article for "${title}"`);
  const body = normalize(text);
  if (forms(q).some((c) => body.includes(c))) {
    return warn(
      q.id,
      "weak-grounding",
      `the answer is in "${title}" but not in the lead section, so confirm this page really supports the claim`,
    );
  }
  return error(
    q.id,
    "ungrounded",
    `the answer appears nowhere in "${title}". Either the answer is wrong, this is the wrong page, or answerAliases is missing the form the page uses.`,
  );
}
