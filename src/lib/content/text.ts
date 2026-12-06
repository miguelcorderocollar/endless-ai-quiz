import { createHash } from "node:crypto";

/** Folds case, accents, quote style and whitespace so near-identical strings compare equal. */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/['']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

export const textHash = (s: string) => createHash("sha1").update(normalize(s)).digest("hex");

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether `term` occurs in `haystack` as a whole word or phrase, not inside a
 * longer one. Both must already be `normalize`d. A plain substring match let
 * "2017" ground inside "120170" and "gan" inside "organization".
 */
export function containsTerm(haystack: string, term: string): boolean {
  if (!term) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, "u").test(haystack);
}
