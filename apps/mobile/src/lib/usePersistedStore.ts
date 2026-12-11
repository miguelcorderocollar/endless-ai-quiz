import { useSyncExternalStore } from "react";

import type { PersistedStore } from "./persistedStore";

/** A store's value in a screen: the empty value until hydrated, then live. */
export function usePersistedStore<T>(store: PersistedStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
