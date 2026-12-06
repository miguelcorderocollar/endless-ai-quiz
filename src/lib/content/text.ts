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
