import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * The one persisted store of the native app: a module-level mirror of one
 * AsyncStorage key, readable synchronously (so `useSyncExternalStore` can paint
 * a returning player's values on the first frame), hydrated once at launch and
 * written through on every change. AsyncStorage is async where the web's
 * localStorage is not, which is the only reason this exists.
 *
 * Whatever comes off disk goes through `sanitize` — for progress and the filter
 * that is the shared core's `sanitizeProgress` / `sanitizeFilter`, the same
 * functions the web reads through — so a value written by an older build, edited
 * by hand or cut off mid-write cannot reach the quiz. `serialize` keeps an old
 * on-disk shape (a wrapper object, a bare array) readable after the move.
 */
export type PersistedStore<T> = {
  /** Stable between changes (a cache slot, safe for `useSyncExternalStore`). Pure. */
  get: () => T;
  subscribe: (listener: () => void) => () => void;
  /** True once a value was read from disk or set. */
  isHydrated: () => boolean;
  /**
   * Reads the key once. A value set before it resolves is never overwritten
   * (a slow disk must not clobber an answer given meanwhile), unless `merge`
   * says how to combine the two; after a `clear` it never merges. Notifies either way.
   */
  hydrate: () => Promise<void>;
  /** Optimistic write-through. A disk failure is swallowed: it costs history, not the answer. */
  set: (next: T) => void;
  /** Back to `empty`, on disk too. */
  clear: () => void;
};

export function createPersistedStore<T>(options: {
  key: string;
  empty: T;
  sanitize: (raw: unknown) => T;
  serialize?: (value: T) => unknown;
  merge?: (stored: T, current: T) => T;
}): PersistedStore<T> {
  const { key, empty, sanitize, serialize = (value: T) => value, merge } = options;
  let value = empty;
  let loaded = false;
  let cleared = false;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const write = (next: T) =>
    void AsyncStorage.setItem(key, JSON.stringify(serialize(next))).catch(() => {});

  return {
    get: () => value,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isHydrated: () => loaded,
    async hydrate() {
      let raw: unknown;
      try {
        const text = await AsyncStorage.getItem(key);
        raw = text ? JSON.parse(text) : undefined;
      } catch {
        raw = undefined; // unreadable: start empty rather than wedge the quiz
      }
      const stored = sanitize(raw);
      if (!loaded) {
        value = stored;
        loaded = true;
      } else if (merge && !cleared) {
        value = merge(stored, value);
        write(value);
      }
      notify();
    },
    set(next) {
      value = next;
      loaded = true;
      write(next);
      notify();
    },
    clear() {
      value = empty;
      loaded = true;
      cleared = true; // a late hydrate must not merge the stored value back
      void AsyncStorage.removeItem(key).catch(() => {});
      notify();
    },
  };
}
