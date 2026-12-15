/**
 * Online/offline as an external store, for `useSyncExternalStore`.
 *
 * `navigator.onLine` is the coarse signal the app needs: the quiz distinguishes
 * "send it now" from "queue it", and the masthead tells the player which one
 * is happening. It cannot tell a captive portal from the real internet, which
 * is exactly why this flag steers the UI and the fast paths, never the source
 * of truth.
 *
 * There is no module state. The snapshot is a pure read of `navigator.onLine`
 * (one of two frozen objects, so `Object.is` is stable between reads), which
 * means a cold offline boot reads the right value on its first render, and
 * the listeners are added by `subscribe`, where React expects side effects,
 * rather than by `getSnapshot`, which it may call during render any number of
 * times.
 */

type NetworkState = { online: boolean };

const ONLINE: NetworkState = Object.freeze({ online: true });
const OFFLINE: NetworkState = Object.freeze({ online: false });

export function subscribeNetwork(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function getNetworkSnapshot(): NetworkState {
  if (typeof navigator === "undefined") return ONLINE;
  return navigator.onLine ? ONLINE : OFFLINE;
}

export function getNetworkServerSnapshot(): NetworkState {
  return ONLINE;
}
