/**
 * Install-prompt plumbing for the PWA build.
 *
 * A module-level store rather than React state: the `beforeinstallprompt`
 * event fires once, at a moment no component is guaranteed to be mounted, and
 * it must not be consumed by the first listener that happens to exist. Same
 * shape as `progress.ts`, so it composes with `useSyncExternalStore`.
 *
 * Two platforms, two mechanisms, and only one of them has an API:
 *
 * - Chromium fires `beforeinstallprompt` with a real prompt object we can open
 *   on demand. It is deliberately stingy about when: the manifest, a service
 *   worker with a fetch handler, HTTPS and some prior engagement are all
 *   required, so a fresh visitor may never get the event. Treat it as an
 *   upgrade, never as a precondition.
 * - iOS has no such event and never will, in Safari or in the Chrome and Edge
 *   builds that run on the same engine. The only route is Share → Add to Home
 *   Screen, so there the UI shows instructions instead of a button that would
 *   do nothing.
 *
 * `beforeinstallprompt` can fire before React has hydrated and this store has
 * started, and it fires once. An inline script in `<head>` (`earlyPrompt.ts`)
 * catches it on the way past and parks it on `window`; `startInstallListener`
 * picks it up from there.
 */

import { EARLY_PROMPT_KEY } from "./earlyPrompt";
import { readItem, removeItem, writeItem } from "../web/storage";

const DISMISS_KEY = "endless-ai:install-dismissed:v1";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * Which manual route to teach when there is no prompt to open. The copy per
 * guide lives in `InstallPrompt.tsx`.
 *
 * - `ios`: Share, then Add to Home Screen (Safari, and Chrome or Edge on iOS).
 * - `samsung`: Samsung Internet's own menu entry.
 * - `firefox-android`: Firefox's menu has a plain Install entry.
 * - `safari-desktop`: Safari on a Mac, File → Add to Dock.
 * - `unsupported`: desktop Firefox cannot install a web app at all.
 * - `menu`: Chromium and anything unknown; an install entry in the menu.
 */
export type InstallGuide =
  | "ios"
  | "samsung"
  | "firefox-android"
  | "safari-desktop"
  | "unsupported"
  | "menu";

export type InstallState = {
  /** Launched from the home screen: there is nothing left to offer. */
  installed: boolean;
  /** A Chromium prompt object is waiting to be opened. */
  canPrompt: boolean;
  /** iOS, not installed: instructions, not a button. */
  needsIOSInstructions: boolean;
  /** Android or desktop Chromium that has not handed us a prompt yet. */
  needsManualInstructions: boolean;
  /** The player said no and should not be asked again. */
  dismissed: boolean;
  /** The manual route for this browser, for when `canPrompt` is false. */
  guide: InstallGuide;
};

type EarlyPromptWindow = Window & { [EARLY_PROMPT_KEY]?: Event };

/**
 * A fresh frozen object per change, never mutated in place.
 * `useSyncExternalStore` compares snapshots with `Object.is`, so returning a
 * rebuilt object on every read would re-render forever.
 */
const UNKNOWN: InstallState = Object.freeze({
  installed: false,
  canPrompt: false,
  needsIOSInstructions: false,
  needsManualInstructions: false,
  dismissed: false,
  guide: "menu",
});

let current: InstallState = UNKNOWN;

const listeners = new Set<() => void>();

let deferred: BeforeInstallPromptEvent | null = null;
let started = false;

function set(patch: Partial<InstallState>) {
  const next = Object.freeze({ ...current, ...patch });
  if (
    next.installed === current.installed &&
    next.canPrompt === current.canPrompt &&
    next.needsIOSInstructions === current.needsIOSInstructions &&
    next.needsManualInstructions === current.needsManualInstructions &&
    next.dismissed === current.dismissed &&
    next.guide === current.guide
  ) {
    return;
  }
  current = next;
  for (const listener of listeners) listener();
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getInstallSnapshot(): InstallState {
  return current;
}

/**
 * Frozen and always the same on both sides of hydration. The real values are
 * discovered in an effect, one render later, which is invisible.
 */
export function getInstallServerSnapshot(): InstallState {
  return UNKNOWN;
}

export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  // iPadOS 13+ reports itself as a Mac; touch points are what give it away.
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/** Picks the manual install route from the browser's own description. */
export function detectInstallGuide(
  userAgent: string,
  platform: string,
  maxTouchPoints: number,
): InstallGuide {
  if (
    /iphone|ipad|ipod/i.test(userAgent) ||
    (platform === "MacIntel" && maxTouchPoints > 1)
  ) {
    return "ios";
  }
  if (/SamsungBrowser/i.test(userAgent)) return "samsung";
  if (/Firefox/i.test(userAgent)) {
    return /Android/i.test(userAgent) ? "firefox-android" : "unsupported";
  }
  // Every Chromium browser, and Opera, carries "Chrome" or "Edg" next to
  // "Safari"; only Safari itself does not.
  if (
    /Macintosh/i.test(userAgent) &&
    /Safari/i.test(userAgent) &&
    !/Chrome|Chromium|Edg|OPR/i.test(userAgent)
  ) {
    return "safari-desktop";
  }
  return "menu";
}

function currentGuide(): InstallGuide {
  return detectInstallGuide(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints,
  );
}

/** Touch input: a phone or tablet, which is where installing is worth offering. */
export function isTouchDevice(): boolean {
  return typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches
  );
}

/**
 * Starts listening. Idempotent, and safe to call from a component that mounts
 * more than once. Nothing here renders, so there is no hydration hazard: the
 * first client render always sees the inert server snapshot and the real
 * values land in the effect right after.
 */
export function startInstallListener(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  // Private mode reads as not dismissed: the prompt is a nicety.
  const dismissed = readItem(DISMISS_KEY) === "1";

  const installed = isStandalone();
  set({
    dismissed,
    installed,
    needsIOSInstructions: !installed && isIOS(),
    // Desktop browsers get no banner: the menu path differs per browser and
    // the profile row already covers anyone who asks. Only phones and tablets
    // have a menu worth walking them through.
    needsManualInstructions: !installed && !isIOS() && isTouchDevice(),
    guide: currentGuide(),
  });

  if (installed) return;

  // The event may already have fired, before this ran (see the header).
  const early = (window as EarlyPromptWindow)[EARLY_PROMPT_KEY];
  if (early) {
    deferred = early as BeforeInstallPromptEvent;
    set({ canPrompt: true, needsManualInstructions: false });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    // Chrome offers a tiny banner of its own for some installs; we would
    // rather own the affordance, so suppress it and keep the event.
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    (window as EarlyPromptWindow)[EARLY_PROMPT_KEY] = event;
    set({ canPrompt: true, needsManualInstructions: false });
  });

  window.addEventListener("appinstalled", () => {
    deferred = null;
    (window as EarlyPromptWindow)[EARLY_PROMPT_KEY] = undefined;
    set({ installed: true, canPrompt: false, needsManualInstructions: false });
  });

  // Leaving fullscreen/standalone (an Android user swiping the app away to
  // the browser) puts the offer back on the table.
  const query = window.matchMedia("(display-mode: standalone)");
  query.addEventListener("change", () => set({ installed: isStandalone() }));
}

/** Opens the deferred prompt. Returns false when there was nothing to open. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const event = deferred;
  deferred = null;
  (window as EarlyPromptWindow)[EARLY_PROMPT_KEY] = undefined;
  set({ canPrompt: false });
  await event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === "accepted") set({ installed: true });
  return true;
}

/** Remembers the refusal. The profile keeps a permanent way back. */
export function dismissInstall(): void {
  writeItem(DISMISS_KEY, "1");
  set({ dismissed: true });
}

export function resetInstallDismissal(): void {
  removeItem(DISMISS_KEY);
  set({ dismissed: false });
}
