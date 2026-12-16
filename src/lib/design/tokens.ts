/**
 * The phone-first type, spacing and tap-target scale (#148). Values only: no
 * React, no CSS, no browser global, so the web and the native app can read the
 * same numbers. The web declares them again as `@theme` variables in
 * `src/app/globals.css`; `tokens.test.ts` parses that block and fails when the
 * two differ, so neither side can drift on its own.
 *
 * Sizes are CSS px on the web (written as rem there, so they still follow the
 * browser's text-size setting) and dp on native. The reasoning, the phone sizes
 * and the bank measurements behind each number are in
 * `docs/design/phone-scale.md`.
 */

export type TypeStep = {
  /** Font size. */
  size: number;
  /** Line height, in the same unit as `size`. */
  line: number;
  /** Letter spacing in em, when the step sets one. */
  tracking?: number;
};

export const TYPE = {
  /** Mono, uppercase: kickers, meta, nav and button text. */
  label: { size: 12, line: 16, tracking: 0.12 },
  /** Secondary copy: hints, notes, the first-run line. */
  "body-sm": { size: 14, line: 20 },
  /** The explanation and other running text. */
  body: { size: 15, line: 22 },
  /** An answer option. One line is a 48 px row with its padding. */
  option: { size: 16, line: 24 },
  /** Options when one of the four is long (`optionDensity`). */
  "option-dense": { size: 14, line: 20 },
  /** The wordmark. */
  brand: { size: 22, line: 28, tracking: -0.02 },
  /** The wordmark from `WIDE` up. */
  "brand-wide": { size: 24, line: 32, tracking: -0.02 },
  /** Popup titles and section headings in long text. */
  heading: { size: 22, line: 28 },
  /** Page headings: profile, categories, end states. */
  title: { size: 28, line: 34 },
  /** The question, by length (`questionStep`). */
  "question-lg": { size: 28, line: 34 },
  "question-md": { size: 24, line: 30 },
  "question-sm": { size: 21, line: 27 },
  /** The same three steps from `WIDE` up, where there is room. */
  "question-wide-lg": { size: 36, line: 44 },
  "question-wide-md": { size: 30, line: 38 },
  "question-wide-sm": { size: 26, line: 33 },
  /** The big numbers on the profile. */
  stat: { size: 56, line: 56, tracking: -0.025 },
  "stat-wide": { size: 72, line: 72, tracking: -0.025 },
} as const satisfies Record<string, TypeStep>;

export type TypeName = keyof typeof TYPE;

/**
 * Named distances. Everything else sits on the 4 px grid (4, 8, 12, 16, 20,
 * 24, 32, 40), which is Tailwind's default step on the web.
 */
export const SPACE = {
  /** Side padding of every screen. */
  gutter: 20,
  /** The same under `NARROW`, where 20 would leave 280 px of text. */
  "gutter-narrow": 16,
  /** Minimum touch target, each way: WCAG 2.5.5 and Apple's 44 pt. */
  target: 44,
  /** Height of the masthead row on a phone. */
  masthead: 48,
} as const;

/** Below this width the gutter narrows (320 px phones). */
export const NARROW = 360;
/** From this width the question uses its wide steps (Tailwind's `sm`). */
export const WIDE = 640;

export type QuestionStep = "lg" | "md" | "sm";

/**
 * Longest question that keeps each step. From the bank (1294 questions): 61%
 * are 90 characters or fewer and keep the full size; 9% are over 140 and get
 * the smallest. At 360 px wide these keep a question to about five lines.
 */
export const QUESTION_LIMITS = { lg: 90, md: 140 } as const;

/** The type step for a question of this many characters. */
export function questionStep(length: number): QuestionStep {
  if (length <= QUESTION_LIMITS.lg) return "lg";
  if (length <= QUESTION_LIMITS.md) return "md";
  return "sm";
}

/** An option longer than this makes all four dense. */
export const OPTION_DENSE_OVER = 56;

export type OptionDensity = "regular" | "dense";

/**
 * All four options share one density, so they never mix sizes. A regular
 * option fits about 32 characters a line at 360 px wide; past 56 the longest
 * one would run to three lines, so the set steps down instead.
 */
export function optionDensity(options: readonly string[]): OptionDensity {
  return options.some((option) => option.length > OPTION_DENSE_OVER) ? "dense" : "regular";
}
