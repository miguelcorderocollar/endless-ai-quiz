/**
 * The design tokens both apps share: palette, type scale, spacing scale and
 * the minimum tap target. Values only, no React and no platform imports, so
 * the web (`src/app/globals.css`) and the native app (`apps/mobile/src/theme.ts`)
 * can each read the same numbers.
 *
 * Sizes are CSS px on the web and dp on native. The web declares them in rem
 * (`px / 16`) so they follow the browser's own text-size setting; the native
 * app follows Android's font scale, capped by `MAX_FONT_SIZE_MULTIPLIER`.
 *
 * Nothing here is generated. `globals.css` restates the web half inside
 * `@theme`, and `tokens.test.ts` parses that block and fails when a value
 * differs from this file. Change a number here, change it there, and the test
 * tells you if you forgot.
 */

export const colors = {
  ink: "#0a0b0d",
  inkRaised: "#121417",
  inkLine: "#23262b",
  paper: "#f2efe9",
  signal: "#d6ff3f",
  signalDim: "#a4c72f",
  fail: "#ff5a36",
  muted: "#6f7580",
} as const;

export type FontRole = "display" | "sans" | "mono";

export type TextStyle = {
  /** px on the web, dp on native. */
  size: number;
  line: number;
  family: FontRole;
  /** 400 regular, 500 medium. Native maps it to a registered family. */
  weight: 400 | 500;
  /** Letter spacing in em. Native multiplies by `size`. */
  tracking: number;
  uppercase: boolean;
};

const text = (
  size: number,
  line: number,
  family: FontRole,
  extra: Partial<Pick<TextStyle, "weight" | "tracking" | "uppercase">> = {},
): TextStyle => ({
  size,
  line,
  family,
  weight: extra.weight ?? 400,
  tracking: extra.tracking ?? 0,
  uppercase: extra.uppercase ?? false,
});

/**
 * The type scale. Keys are the names of the `text-*` utilities on the web.
 * `bodyLong` is the explanation (16 / 26): the same size as `body` with the
 * looser leading a paragraph needs.
 */
export const type = {
  /** Kickers, meta and nav text. */
  label: text(12, 16, "mono", { tracking: 0.14, uppercase: true }),
  /** All button text. */
  action: text(13, 16, "mono", { weight: 500, tracking: 0.12, uppercase: true }),
  /** Footnotes and errors. */
  caption: text(13, 20, "sans"),
  /** Secondary copy. */
  bodySm: text(14, 22, "sans"),
  /** Option text. */
  body: text(16, 24, "sans"),
  /** The explanation. */
  bodyLong: text(16, 26, "sans"),
  /** Page headings. */
  title: text(30, 36, "display"),
  /** The question on phones; `questionWide` from `QUESTION_BREAKPOINT` up. */
  question: text(28, 35, "display"),
  questionWide: text(36, 45, "display"),
  /** Dialog titles and the section headings of text pages. */
  heading: text(24, 32, "display"),
  /** The wordmark. */
  brand: text(24, 32, "display", { tracking: -0.025 }),
  /** The Elo and done numbers. */
  stat: text(64, 64, "display", { tracking: -0.025 }),
} as const;

export type TypeName = keyof typeof type;

/** Width in px from which the question switches to `questionWide`. */
export const QUESTION_BREAKPOINT = 640;

/** The spacing scale: a 4 step, in px / dp. */
export const spacing = [4, 8, 12, 16, 20, 24, 32, 40, 56] as const;

/** Side gutter and bottom inset of every screen. */
export const GUTTER = 20;
export const BOTTOM_INSET = 40;

/** Minimum tappable box on touch, icons and inline text links included. */
export const TARGET = 44;

/**
 * Cap on how far native text follows Android's system font size. At 1.3 the
 * 28dp question renders at 36dp, still inside what a phone screen holds.
 */
export const MAX_FONT_SIZE_MULTIPLIER = 1.3;
