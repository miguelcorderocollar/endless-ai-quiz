/**
 * First-visit state that is not progress: whether the one-time Elo explanation
 * has been shown. Kept apart from `progress.ts` so a reset of progress does not
 * bring the explanation back, and so storage trouble stays contained here.
 */
const ELO_EXPLAINED_KEY = "endless-ai:elo-explained:v1";

// Storage can be unavailable (private mode, blocked site data). The module
// flag keeps the explanation to once per page load in that case, rather than
// repeating it after every answer.
let eloExplainedInMemory = false;

export function hasSeenEloExplained(): boolean {
  if (eloExplainedInMemory) return true;
  try {
    return window.localStorage.getItem(ELO_EXPLAINED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markEloExplained(): void {
  eloExplainedInMemory = true;
  try {
    window.localStorage.setItem(ELO_EXPLAINED_KEY, "1");
  } catch {
    /* in-memory flag above still holds for this page load */
  }
}

/** "1,035": fixed locale so the server and client render the same text. */
export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** Signed Elo change for display: "+12", "−18" (a real minus sign), "±0". */
export function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return "±0";
}
