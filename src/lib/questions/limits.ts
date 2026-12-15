/**
 * Hard length caps (#49), so one question fits one phone screen with all four
 * options visible. The quiz never clamps or truncates, so every extra line
 * pushes the options below the fold.
 *
 * Enforced by `npm run validate` as an error, not by `questionSchema`: the
 * runtime bank parse drops rows that fail the schema, and a row that is merely
 * long should fail the gate, not vanish from play. The schema's own maxima are
 * structural ceilings only.
 *
 * Counted in code points, so an emoji or a CJK name counts as one character.
 *
 * This file has no imports on purpose: `convex/questions.ts` enforces the same
 * caps in `sync` (#72), and it must not pull zod into the backend bundle.
 */
export const LENGTH_CAPS = { text: 200, option: 80, explanation: 500 } as const;

/** A question has exactly this many options. */
export const OPTION_COUNT = 4;

const codePoints = (s: string) => [...s].length;

/** One message per field over its cap, empty when the question fits. */
export function lengthViolations(q: { text: string; options: string[]; explanation: string }): string[] {
  const out: string[] = [];
  const text = codePoints(q.text);
  if (text > LENGTH_CAPS.text) out.push(`text is ${text} characters, cap is ${LENGTH_CAPS.text}`);
  q.options.forEach((option, i) => {
    const n = codePoints(option);
    if (n > LENGTH_CAPS.option) {
      out.push(`option ${"ABCD"[i] ?? i + 1} is ${n} characters, cap is ${LENGTH_CAPS.option}`);
    }
  });
  const explanation = codePoints(q.explanation);
  if (explanation > LENGTH_CAPS.explanation) {
    out.push(`explanation is ${explanation} characters, cap is ${LENGTH_CAPS.explanation}`);
  }
  return out;
}

/**
 * The invariants `questions:sync` refuses to write without: four options, an
 * answer that is one of them, and the length caps. `validate` checks the same
 * things earlier and with better messages; this is the backstop for a
 * `convex run` that skipped it. Empty when the question is fine.
 */
export function syncViolations(q: { text: string; options: string[]; answer: string; explanation: string }): string[] {
  const out: string[] = [];
  if (q.options.length !== OPTION_COUNT) out.push(`has ${q.options.length} options, needs exactly ${OPTION_COUNT}`);
  if (!q.options.includes(q.answer)) out.push("answer is not one of the options");
  out.push(...lengthViolations(q));
  return out;
}

/**
 * The most done ids one `userProgress` row holds (#108). Ids are never reused,
 * so the real bound is every id ever issued, not the current bank. At 5,000
 * eight-character ids a maximal row measures 58.1 KiB, under Convex's 64 KB
 * budget for it and far under the 8,192-element array limit. The rollup
 * writer stops appending here rather than fail an answer, and `npm run
 * validate` errors before the issued ids reach it (`checks/idCeiling.ts`).
 */
export const DONE_IDS_MAX = 5_000;
