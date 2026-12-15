"use client";

import { useEffect } from "react";

import { registerWorker } from "@/lib/pwa/register";

/**
 * Registers `public/sw.js`. Renders nothing.
 *
 * Production only, and that is a hard requirement rather than caution. In
 * `next dev` the chunks are not content-hashed and are rebuilt on every edit,
 * so a cache-first worker pins the first version the browser ever saw and the
 * dev server appears to be serving stale code with no way to shake it loose
 * except a manual unregister. Registering from `public/` also means the script
 * itself is served verbatim with no build-time fingerprinting, which is why
 * the worker owns its cache version instead. The registration and the update
 * checks live in `lib/pwa/register.ts`.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    const start = () =>
      registerWorker({ container: navigator.serviceWorker, document });

    // Hydration can finish after `load` has already fired, in which case the
    // listener would never run.
    if (document.readyState === "complete") return start();

    let stop: (() => void) | undefined;
    const onLoad = () => {
      stop = start();
    };
    window.addEventListener("load", onLoad);
    return () => {
      window.removeEventListener("load", onLoad);
      stop?.();
    };
  }, []);

  return null;
}
