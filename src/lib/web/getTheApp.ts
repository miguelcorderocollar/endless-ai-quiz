/**
 * "Get the app" (#117): where the call to action points, and whether the
 * player has put it away.
 *
 * The target is configured here and nowhere else. Until a store listing
 * exists the native apps are "coming soon", so it points at the section of
 * `/landing` that says so, never at a store or an APK (no dead link). When the
 * Play listing goes live (#132), change `GET_THE_APP` and every call to action
 * follows.
 */

import type { Route } from "next";

import { APPS_SECTION_ID } from "../landing/copy";
import { readItem, removeItem, writeItem } from "./storage";

export type AppTarget = {
  /**
   * Where the call to action goes. A `Route`, so with typed routes a page of
   * ours that stops existing fails the build instead of shipping a dead link.
   */
  href: Route;
  /** A store listing (opens outside the app) rather than a page of ours. */
  external: boolean;
  /** The small label beside the heading: what the player can do today. */
  status: string;
  /** The button. */
  action: string;
};

export const GET_THE_APP: AppTarget = {
  href: `/landing#${APPS_SECTION_ID}` as const,
  external: false,
  status: "coming soon",
  action: "see what's coming",
};

/** The same bar as the install banner: enough history to plausibly want it. */
export const APP_CTA_MIN_ANSWERED = 10;

const DISMISS_KEY = "endless-ai:app-cta-dismissed:v1";

/** Private mode reads as not dismissed: the call to action is a nicety. */
export function isAppCtaDismissed(): boolean {
  return readItem(DISMISS_KEY) === "1";
}

export function dismissAppCta(): void {
  writeItem(DISMISS_KEY, "1");
}

export function resetAppCtaDismissal(): void {
  removeItem(DISMISS_KEY);
}

/** Whether the profile shows the call to action. */
export function showAppCta(answered: number, dismissed: boolean): boolean {
  return !dismissed && answered >= APP_CTA_MIN_ANSWERED;
}
