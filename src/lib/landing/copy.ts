import type { LandingFacts } from "./facts";

/**
 * Every word on the landing page, in one place, so the copy can be edited
 * without reading layout code. Numbers come from `LandingFacts` (the bank at
 * build time); a line that needs one takes the facts and still reads properly
 * when they are unavailable (`count === 0`).
 */

export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

export const LANDING_TITLE = "Endless AI: the endless quiz about AI";

export function landingDescription(facts: LandingFacts): string {
  const bank = facts.count > 0 ? `${formatCount(facts.count)} curated questions` : "Curated questions";
  return `${bank} about AI. Each answer comes with the reason, and nearly always a source. No sign-up, no timer, and it plays offline.`;
}

/** The one line under each headline. */
export function lede(facts: LandingFacts): string {
  const bank = facts.count > 0 ? `${formatCount(facts.count)} curated questions` : "Curated questions";
  return `${bank}, from Deep Blue to this year's models. Each answer comes with the reason, and nearly always a source.`;
}

/**
 * The anchor of the "coming soon" apps section. The profile's "Get the app"
 * points here until there is a store listing (`src/lib/web/getTheApp.ts`).
 */
export const APPS_SECTION_ID = "apps";

export const HEADLINE = "Find out what you really know about AI.";

export const COPY = {
  kicker: "an endless quiz about AI",
  cta: "play now",
  reassurance: "free · no sign-up · no timer",
  /** The last line of the share image. */
  share: ["sourced answers", "no sign-up"],

  sample: {
    kicker: "try one",
    right: "correct",
    wrong: "not quite",
    elo: "your elo",
    more: "keep playing",
    learn: "learn",
  },

  stats: {
    questions: "questions",
    categories: "categories",
    sourced: "sourced",
  },

  how: {
    heading: "How it works",
    steps: [
      { title: "Answer", body: "Four options and no timer. Take as long as you like." },
      {
        title: "Learn",
        body: "The reason appears at once, with a link to Wikipedia or the primary source.",
      },
      {
        title: "Climb",
        body: "Your Elo moves with every answer, and the next question is picked to match it.",
      },
    ],
  },

  categories: { heading: "What it covers" },

  install: {
    heading: "Plays offline",
    body: "Install it from your browser. The whole bank comes with it, so it works on a plane.",
  },

  phones: {
    kicker: "coming soon",
    heading: "Android and iOS apps",
    body: "Native apps are on the way, with an account and ranked play. Until then, the web version is the whole quiz, and your progress stays in your browser.",
  },

  closing: { heading: "Start with one question." },

  footer: {
    by: "Made by Miguel Cordero Collar",
    source: "Source on GitHub",
    sourceHref: "https://github.com/miguelcorderocollar/endless-ai-quiz",
    privacy: "Privacy",
  },
} as const;
