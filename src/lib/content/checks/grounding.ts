import type { Question } from "../../questions/schema";
import { type Finding, error, warn } from "../finding";
import { containsTerm, normalize } from "../text";

/**
 * What a Wikipedia lead lookup gives back. Structural, so tests need no network.
 * `transient` marks a failure of the lookup itself (rate limit, outage), as
 * opposed to a finding about the page ("no such article"): the first says the
 * run could not check, the second says the content is wrong.
 */
export type Page = { ok: true; intro: string } | { ok: false; reason: string; transient?: boolean };

/** A form shorter than this proves nothing by appearing in an article ("8", "x", "go"). */
export const MIN_GROUNDING_LENGTH = 3;

const forms = (q: Question) => [q.answer, ...q.answerAliases].map(normalize).filter(Boolean);

/** The forms of the answer that occur in `text` as whole words. */
const hits = (q: Question, text: string) => {
  const haystack = normalize(text);
  return forms(q).filter((form) => containsTerm(haystack, form));
};

/**
 * A lookup that could not run. A warning, never an error: a flaky run must not
 * read as broken content (#72), and a re-run picks up what was fetched and cached.
 */
export const unchecked = (q: Question, what: string): Finding =>
  warn(q.id, "unchecked", `could not check ${what}; re-run \`npm run validate\` (this is the network, not the question)`);

/** A question with no source has to teach on its own, so a thin explanation is an error. */
export function checkNoSource(q: Question): Finding[] {
  if (q.source.kind !== "none" || q.explanation.length >= 60) return [];
  return [
    error(q.id, "ungrounded", "no source, so the explanation has to carry the whole thing on its own and is too short"),
  ];
}

/** Matching only a tiny form proves nothing, so it is flagged for a human instead of passing. */
function shortOnly(q: Question, matched: string[], where: string): Finding | null {
  if (matched.some((form) => form.length >= MIN_GROUNDING_LENGTH)) return null;
  return warn(
    q.id,
    "weak-grounding",
    `the only match in ${where} is ${matched.map((m) => `"${m}"`).join(" or ")}, too short to prove the answer; add a longer alias or confirm the page supports it`,
  );
}

/**
 * Checks the answer against the article's lead, as a whole word or phrase.
 * `"miss"` means the lead does not mention it, which is only a warning if the
 * body does (`checkBody`).
 */
export function checkLead(q: Question, page: Page): Finding | "miss" | null {
  if (!page.ok) {
    return page.transient
      ? unchecked(q, `the Wikipedia lead (${page.reason})`)
      : error(q.id, "ungrounded", `wikipedia check failed, ${page.reason}`);
  }
  const matched = hits(q, page.intro);
  if (matched.length === 0) return "miss";
  return shortOnly(q, matched, "the lead");
}

/** Offline stand-in for `checkBody`: the full article is not read, so a lead miss is only flagged. */
export function offlineMiss(q: Question): Finding {
  return warn(q.id, "weak-grounding", "answer absent from cached lead; full article not checked (offline mode)");
}

/**
 * Lead section misses are only a warning if the answer is somewhere in the
 * article body. The fetcher resolves to the text, `null` when the article has
 * none, or `undefined` when it could not be fetched at all.
 */
export async function checkBody(
  q: Question,
  fetchFullText: (title: string) => Promise<string | null | undefined>,
): Promise<Finding> {
  if (q.source.kind !== "wikipedia") throw new Error(`${q.id}: not a wikipedia source`);
  const { title } = q.source;
  const text = await fetchFullText(title);
  if (text === undefined) return unchecked(q, `the full article "${title}"`);
  if (!text) return error(q.id, "ungrounded", `the article "${title}" has no readable text`);
  const matched = hits(q, text);
  if (matched.length > 0) {
    return (
      shortOnly(q, matched, `"${title}"`) ??
      warn(
        q.id,
        "weak-grounding",
        `the answer is in "${title}" but not in the lead section, so confirm this page really supports the claim`,
      )
    );
  }
  return error(
    q.id,
    "ungrounded",
    `the answer appears nowhere in "${title}". Either the answer is wrong, this is the wrong page, or answerAliases is missing the form the page uses.`,
  );
}
