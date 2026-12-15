/**
 * "Get the app" (#117): where the call to action points, whether it shows at
 * all, and whether the player has put it away.
 *
 * The target is configured here and nowhere else. There is no store listing
 * yet, so `url` is null and the profile does not offer the app: no card, no
 * dismiss state, only the quiet "coming soon" in the standing note, which
 * links to the apps section of `/landing`. When the Play listing goes live
 * (#132), set `GET_THE_APP.url` to it and the card appears as designed.
 */

import { APPS_SECTION_ID } from "../landing/copy";
import { readItem, removeItem, writeItem } from "./storage";

export type AppTarget = {
  /**
   * The store listing the card links to, or null while the app is not out.
   * Null means the card never shows. Never an APK and never a placeholder.
   */
  url: string | null;
  /** The small label beside the heading: what the player can do today. */
  status: string;
  /** The button. */
  action: string;
};

export const GET_THE_APP: AppTarget = {
  url: null,
  status: "available now",
  action: "get the app",
};

/** Where the note's "coming soon" goes while there is no listing: a page of ours. */
export const APP_COMING_SOON_HREF = `/landing#${APPS_SECTION_ID}` as const;

/** Whether a real app URL is configured, so the card may show at all. */
export function isAppAvailable(target: AppTarget = GET_THE_APP): boolean {
  return typeof target.url === "string" && /^https:\/\//.test(target.url);
}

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

/**
 * Whether the profile shows the call to action: only once the app is out, the
 * player has answered enough, and has not put it away.
 */
export function showAppCta(
  answered: number,
  dismissed: boolean,
  target: AppTarget = GET_THE_APP,
): boolean {
  return isAppAvailable(target) && !dismissed && answered >= APP_CTA_MIN_ANSWERED;
}
