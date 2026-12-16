/**
 * The player's settings. Pure and shared, like the progress model: the web
 * store is `src/lib/web/settings.ts`, and the app can keep the same shape in
 * its own storage.
 */
export type Settings = {
  /**
   * Whether the explanation and its Learn link open by themselves after an
   * answer. Off, the reveal shows only the verdict and Next, with a button to
   * open the explanation for that one question.
   */
  explanations: boolean;
};

export const DEFAULT_SETTINGS: Settings = { explanations: true };

/**
 * Settings as stored, with anything unknown or malformed replaced by its
 * default: an older build, a hand edit or a newer build's extra field must
 * never leave a setting in a state the UI cannot show.
 */
export function sanitizeSettings(raw: unknown): Settings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return DEFAULT_SETTINGS;
  const explanations = (raw as { explanations?: unknown }).explanations;
  return {
    explanations: typeof explanations === "boolean" ? explanations : DEFAULT_SETTINGS.explanations,
  };
}
