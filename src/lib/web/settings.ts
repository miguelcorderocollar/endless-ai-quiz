import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from "../quiz/settings";
import { readJson, writeJson } from "./storage";

/**
 * The web's settings store (#148): this browser's localStorage, validated on
 * read, never uploaded. The model is `src/lib/quiz/settings.ts`. The key is
 * listed in the privacy notice (`src/app/privacy/page.tsx`).
 */
const KEY = "endless-ai:settings:v1";

export function readSettings(): Settings {
  return readJson(KEY, sanitizeSettings, DEFAULT_SETTINGS);
}

let cached: Settings | null = null;
const listeners = new Set<() => void>();

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Read once per page load on the client; the cached reference keeps `useSyncExternalStore` stable. */
export function getSettingsSnapshot(): Settings {
  if (typeof window !== "undefined" && !cached) cached = readSettings();
  return cached ?? DEFAULT_SETTINGS;
}

/** The server renders the defaults, so hydration matches a first visit. */
export function getSettingsServerSnapshot(): Settings {
  return DEFAULT_SETTINGS;
}

export function updateSettings(change: Partial<Settings>): void {
  cached = sanitizeSettings({ ...getSettingsSnapshot(), ...change });
  writeJson(KEY, cached);
  for (const listener of listeners) listener();
}

/** Test seam: forget the page-load cache. */
export function resetSettingsCache(): void {
  cached = null;
}
