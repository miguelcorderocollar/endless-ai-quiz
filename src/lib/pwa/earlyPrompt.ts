/**
 * Catches `beforeinstallprompt` before React is listening.
 *
 * Chromium fires the event once, when its install heuristics pass, which can
 * be before the app has hydrated and `startInstallListener` has run. An event
 * nobody was listening for is gone, and the player is left with manual
 * instructions in a browser that could have offered a button. The inline
 * script below runs while the document is parsed, so it is always first. It
 * suppresses Chrome's own mini-infobar (the app owns the affordance) and
 * parks the event on `window`, where the install store reads it on start.
 */

export const EARLY_PROMPT_KEY = "__earlyInstallPrompt";

/** Plain ES5 on purpose: it is inlined into every document, unminified. */
export const EARLY_PROMPT_SCRIPT = `window.addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.${EARLY_PROMPT_KEY}=e;});`;
