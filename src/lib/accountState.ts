import { readProgress, updateProgress } from "./progress";
import { EMPTY_PROGRESS, sanitizeProgress, type SavedProgress } from "./quiz/progress";
import { attributeUntaggedAnswers, clearOutbox, getOutboxSnapshot, invalidateOutboxDrains } from "./answers/outbox";
import { clearProfileCache, clearQuizCaches, readProfileCache } from "./web/bankCache";
import { clearQuizSession } from "./web/session";
import { readJson, removeItem, writeJson } from "./web/storage";

const GUEST_KEY = "endless-ai:guest-progress:v1";
let guestSnapshot: SavedProgress | null = null;
let signOutCleared = false;
let signOutInFlight = false;

/** Call before authentication can overwrite the guest's progress. */
export function snapshotGuestProgress(): void {
  signOutCleared = false;
  guestSnapshot = readProgress();
  // The in-memory snapshot survives if storage is unavailable.
  writeJson(GUEST_KEY, guestSnapshot);
}

function restoreGuestProgress(): SavedProgress {
  // An absent or unreadable snapshot falls back to the in-memory one, then empty.
  return readJson(GUEST_KEY, sanitizeProgress, null) ?? guestSnapshot ?? { ...EMPTY_PROGRESS };
}

/**
 * Shared local cleanup for sign-out, reset, and account deletion (#81).
 * Reset and deletion remove this account's queue, or all queues for an unknown
 * handle. Sign-out binds untagged events to the outgoing owner, dropping them
 * only if ownership is unknown. Deletion also discards the guest snapshot.
 * Preferences and the PWA shell survive.
 */
export function clearLocalAccountState(
  options: { reason: "signOut" } | { reason: "reset" | "deletion"; account: string | null },
): void {
  if (options.reason === "signOut" && signOutCleared) return;
  if (options.reason !== "reset") signOutCleared = true;
  invalidateOutboxDrains();
  if (options.reason !== "signOut") clearOutbox(options.account);
  else attributeUntaggedAnswers(readProfileCache()?.handle ?? null);
  clearQuizCaches();
  if (options.reason !== "reset") clearProfileCache();
  clearQuizSession();
  updateProgress(options.reason === "signOut" ? restoreGuestProgress() : { ...EMPTY_PROGRESS });
  if (options.reason === "deletion") {
    guestSnapshot = null;
    removeItem(GUEST_KEY);
  }
}

export const SIGN_OUT_TIMEOUT_MS = 2500;

async function bounded<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Navigation follows a bounded flush, auth teardown, and local cleanup. */
export async function signOutAndClear(
  signOut: () => Promise<void>,
  options: {
    drain?: () => Promise<unknown>;
    clearTokens?: () => void;
    timeoutMs?: number;
  } = {},
): Promise<number> {
  if (signOutInFlight) throw new Error("Sign-out already in progress");
  signOutInFlight = true;
  try {
    const timeoutMs = options.timeoutMs ?? SIGN_OUT_TIMEOUT_MS;
    const account = readProfileCache()?.handle ?? null;
    if (options.drain) {
      try { await bounded(options.drain(), timeoutMs); } catch { /* Park for the owner. */ }
    }
    // Give still-authenticated untagged answers a chance to sync first. A failed
    // sign-out must retain them even when no handle has resolved yet.
    if (account !== null) attributeUntaggedAnswers(account);
    invalidateOutboxDrains();
    try {
      await bounded(signOut(), timeoutMs);
    } catch (error) {
      if (!options.clearTokens) throw error;
      options.clearTokens();
    }
    clearLocalAccountState({ reason: "signOut" });
    return account === null ? 0 : getOutboxSnapshot().pending.filter(event =>
      event.account === account,
    ).length;
  } finally {
    signOutInFlight = false;
  }
}

/** Both SDK auth flips and storage events can report the same transition. */
export function handleSessionEnded(reload: () => void): void {
  if (signOutInFlight || signOutCleared) return;
  clearLocalAccountState({ reason: "signOut" });
  reload();
}

export function parkedAnswersMessage(count: number): string {
  return `${count} unsynced ${count === 1 ? "answer remains" : "answers remain"} on this device for this account. Sign in again to sync ${count === 1 ? "it" : "them"}.`;
}

/** SDK storage keys are scoped to the configured Convex URL. */
export function clearLocalAuthTokens(url: string): void {
  const namespace = url.replace(/[^a-zA-Z0-9]/g, "");
  for (const key of ["__convexAuthJWT", "__convexAuthRefreshToken"]) {
    removeItem(`${key}_${namespace}`);
  }
}

export function handleAuthTokenRemoval(
  event: Pick<StorageEvent, "key" | "newValue">,
  url: string,
  reload: () => void,
): void {
  const key = `__convexAuthJWT_${url.replace(/[^a-zA-Z0-9]/g, "")}`;
  if (event.key !== key || event.newValue !== null) return;
  handleSessionEnded(reload);
}

/** Stop replay before issuing the reset mutation, then clear only on success. */
export async function resetProgressAndClear(
  reset: () => Promise<unknown>, account: string | null,
): Promise<void> {
  invalidateOutboxDrains();
  await reset();
  clearLocalAccountState({ reason: "reset", account });
}
