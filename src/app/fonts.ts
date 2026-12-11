import { IBM_Plex_Mono, IBM_Plex_Sans, Instrument_Serif } from "next/font/google";

/**
 * The three typefaces, declared once. The root layout and `global-error.tsx`
 * both put them on `<html>`: the global error page replaces the root layout,
 * so it has to bring its own fonts to stay in the site's design.
 */
const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});

const instrument = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-instrument",
  display: "swap",
});

/** The class list for `<html>`: each font's CSS variable. */
export const FONT_VARIABLES = `${plexSans.variable} ${plexMono.variable} ${instrument.variable}`;
