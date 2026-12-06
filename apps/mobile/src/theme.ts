import type { Insets, TextStyle } from "react-native";

import {
  BOTTOM_INSET,
  GUTTER,
  MAX_FONT_SIZE_MULTIPLIER,
  QUESTION_BREAKPOINT,
  TARGET,
  colors,
  spacing,
  type,
  type TypeName,
} from "@shared/lib/design/tokens";

/**
 * Palette, type scale, spacing and tap target all come from
 * `src/lib/design/tokens.ts`, the module the web's `globals.css` is tested
 * against. This file only adapts those numbers to React Native; it holds no
 * values of its own, so the two apps cannot drift apart. See "Type and
 * spacing" in docs/native-parity.md.
 */
export {
  BOTTOM_INSET,
  GUTTER,
  MAX_FONT_SIZE_MULTIPLIER,
  QUESTION_BREAKPOINT,
  TARGET,
  colors,
  spacing,
  type,
};

/**
 * Font family names registered by `useFonts` in the root layout, from the same
 * Google fonts the web app loads through `next/font`. Native needs them
 * installed as assets; there is no `system-ui` fallback that looks close, and
 * Instrument Serif is the whole character of the thing.
 */
export const fonts = {
  display: "InstrumentSerif_400Regular",
  displayItalic: "InstrumentSerif_400Regular_Italic",
  sans: "IBMPlexSans_400Regular",
  sansMedium: "IBMPlexSans_500Medium",
  sansSemibold: "IBMPlexSans_600SemiBold",
  mono: "IBMPlexMono_400Regular",
  monoMedium: "IBMPlexMono_500Medium",
} as const;

function family(role: (typeof type)[TypeName]["family"], weight: 400 | 500): string {
  if (role === "display") return fonts.display;
  if (role === "sans") return weight === 500 ? fonts.sansMedium : fonts.sans;
  return weight === 500 ? fonts.monoMedium : fonts.mono;
}

/** A step of the shared type scale as a React Native text style. */
export function textStyle(name: TypeName): TextStyle {
  const token = type[name];
  return {
    fontFamily: family(token.family, token.weight),
    fontSize: token.size,
    lineHeight: token.line,
    // The scale states tracking in em, as CSS does; RN wants dp.
    ...(token.tracking !== 0 ? { letterSpacing: token.tracking * token.size } : {}),
    ...(token.uppercase ? { textTransform: "uppercase" as const } : {}),
  };
}

/** The web's `.label` utility: mono, small, wide tracking, uppercase. */
export const label = textStyle("label");

/** The web's `.action` utility: the same voice, heavier, for every button. */
export const action = textStyle("action");

/** The question's step: phone size under the breakpoint, wide size from it. */
export function questionStyle(windowWidth: number): TextStyle {
  return textStyle(windowWidth >= QUESTION_BREAKPOINT ? "questionWide" : "question");
}

/**
 * `hitSlop` that grows a box of `width` x `height` dp to at least `TARGET` in
 * each direction, so an icon or a text link keeps its visual size and still has
 * a 44dp reach, as the web's `hit` utility does. Pass the box's real size, or
 * for a word its approximate width: an axis that is already 44 gets none.
 */
export function hitSlopFor(width: number, height: number): Insets {
  const x = Math.max(0, (TARGET - width) / 2);
  const y = Math.max(0, (TARGET - height) / 2);
  return { top: y, bottom: y, left: x, right: x };
}

/** `rise` from globals.css, as a reusable Animated value. 0.4s, same curve. */
export const RISE_DURATION = 400;
export const RISE_CURVE = [0.2, 0.7, 0.2, 1] as const;

/** globals.css `.stagger > *` delays. Index into this for the nth-child delay. */
export const STAGGER_DELAYS = [30, 80, 130, 180, 230, 280] as const;
