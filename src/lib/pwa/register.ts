/**
 * Registers `public/sw.js` and keeps a long-lived tab checking for a new one.
 *
 * Kept apart from `ServiceWorker.tsx` so it can be driven with a mocked
 * registration: a headless run cannot make a browser block service workers, or
 * wait an hour.
 *
 * Why the checks exist: a browser re-fetches `sw.js` on navigation, and that is
 * the only time it does by itself. An installed app left open for days has no
 * navigations, so it would never see a deploy. `registration.update()` is the
 * explicit version of the same check.
 */

import { markUpdateReady } from "./update";

export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

export type WorkerRegistration = Pick<
  ServiceWorkerRegistration,
  "waiting" | "installing" | "addEventListener" | "update"
>;

export type RegisterEnv = {
  container: {
    register: (url: string, options: RegistrationOptions) => Promise<WorkerRegistration>;
    controller: ServiceWorker | null;
  };
  document: {
    visibilityState: string;
    addEventListener: (type: "visibilitychange", listener: () => void) => void;
    removeEventListener: (type: "visibilitychange", listener: () => void) => void;
  };
  /** Called when a new worker is installed and parked behind the running one. */
  onUpdateReady?: () => void;
  intervalMs?: number;
};

function watchForUpdate(registration: WorkerRegistration, env: RegisterEnv) {
  const ready = env.onUpdateReady ?? markUpdateReady;
  // A `waiting` worker on first contact means a deploy landed between the
  // page load and the registration completing.
  if (registration.waiting) {
    ready();
    return;
  }
  registration.addEventListener("updatefound", () => {
    const incoming = registration.installing;
    if (!incoming) return;
    incoming.addEventListener("statechange", () => {
      if (incoming.state === "installed" && env.container.controller) ready();
    });
  });
}

/**
 * Registers the worker and schedules update checks: when the tab becomes
 * visible again, and every hour. Returns a function that stops the checks.
 *
 * A registration that fails (Firefox private mode, an enterprise policy that
 * blocks workers) is swallowed on purpose. The quiz is fully playable without
 * the worker, which only adds offline launch and install, and an unhandled
 * rejection would just be noise in the console and in error reporting. The same
 * goes for `update()`, which rejects whenever the network is down.
 */
export function registerWorker(env: RegisterEnv): () => void {
  let stopped = false;
  let registration: WorkerRegistration | null = null;

  const check = () => {
    if (!registration) return;
    try {
      registration.update().catch(() => {});
    } catch {
      /* a registration in a bad state has nothing to check */
    }
  };
  const onVisibility = () => {
    if (env.document.visibilityState === "visible") check();
  };

  env.document.addEventListener("visibilitychange", onVisibility);
  const timer = setInterval(check, env.intervalMs ?? UPDATE_CHECK_INTERVAL_MS);

  env.container
    // The worker is a plain static file, so let it hit the network every time
    // instead of trusting the HTTP cache for up to 24h. Otherwise a fixed sw.js
    // can sit behind an old copy and the update never lands.
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
    .then((registered) => {
      if (stopped) return;
      registration = registered;
      watchForUpdate(registered, env);
    })
    .catch(() => {});

  return () => {
    stopped = true;
    clearInterval(timer);
    env.document.removeEventListener("visibilitychange", onVisibility);
  };
}
