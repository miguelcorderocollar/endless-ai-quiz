import { createPersistedStore } from "./persistedStore";

/**
 * For each signed-in account, how many server-scored answers the device's done
 * list is known to account for (#239). `syncOnSignIn` reads `myStats` at every
 * launch; when its `serverAnswered` equals the count stored here the done list
 * on the device is the account's, and the `progress:doneIds` read (the biggest
 * read of a launch, up to 50 KB for a long-time player) is skipped. A count that
 * moved means another device played (or this one's answers have not all landed),
 * so the list is read again.
 *
 * Keyed by handle, the identity the outbox attributes answers by. A missing key
 * means "unknown, read the list", which is always safe, so every doubt clears
 * the entry rather than guessing: sign-out (a guest's answers change the list
 * without moving any account's count), a progress reset, and a drain whose count
 * the device cannot fully explain.
 *
 * It is kept as a persisted store (#184) so a cold launch finds it.
 */
export type DoneSyncCounts = Record<string, number>;

/** More than a few accounts on one phone is not a case worth growing the store for. */
const MAX_ACCOUNTS = 8;

export function sanitizeDoneSync(value: unknown): DoneSyncCounts {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: DoneSyncCounts = {};
  for (const [handle, count] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_ACCOUNTS) break;
    if (handle !== "" && typeof count === "number" && Number.isInteger(count) && count >= 0) out[handle] = count;
  }
  return out;
}

export const doneSyncStore = createPersistedStore<DoneSyncCounts>({
  key: "endless-ai:done-sync:v1",
  empty: {},
  sanitize: sanitizeDoneSync,
});

/** The count the device's done list matches for this account, or undefined when unknown. */
export function readDoneSyncCount(account: string | null): number | undefined {
  return account === null ? undefined : doneSyncStore.get()[account];
}

export function writeDoneSyncCount(account: string, count: number): void {
  const current = doneSyncStore.get();
  if (current[account] === count) return;
  const rest = Object.fromEntries(Object.entries(current).filter(([handle]) => handle !== account));
  // Newest last; past the cap the oldest entry goes.
  const entries = [...Object.entries(rest), [account, count] as const].slice(-MAX_ACCOUNTS);
  doneSyncStore.set(Object.fromEntries(entries));
}

/** Forgets one account's count, or every account's. */
export function clearDoneSync(account?: string | null): void {
  if (account === undefined) {
    doneSyncStore.clear();
    return;
  }
  if (account === null || !(account in doneSyncStore.get())) return;
  doneSyncStore.set(Object.fromEntries(Object.entries(doneSyncStore.get()).filter(([handle]) => handle !== account)));
}

export const hydrateDoneSync = doneSyncStore.hydrate;
