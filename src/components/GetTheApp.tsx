"use client";

import Link from "next/link";
import { useState } from "react";

import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import {
  GET_THE_APP,
  dismissAppCta,
  isAppCtaDismissed,
  showAppCta,
} from "@/lib/web/getTheApp";
import { ButtonLink } from "./Button";

/** Opens a store listing in a new tab; a page of ours stays in this one. */
function targetProps() {
  return GET_THE_APP.external ? { target: "_blank", rel: "noopener noreferrer" } : {};
}

/**
 * The profile's "Get the app" (#117). Shown once the player has answered ten
 * questions, put away for good by the ×. The web is guest-only, so this never
 * offers an account here: it says what the app adds and links to the one
 * configured target (`GET_THE_APP`).
 *
 * It sits beside the install row, not instead of it, on every platform for
 * now: the native apps are not out yet, so installing the web app is the only
 * install a player can do today. The reasoning per platform is in #117.
 */
export function GetTheAppCta({ answered }: { answered: number }) {
  // Null until read: the server has no storage, so the first client render
  // must not guess either. Read before paint, so a dismissed card never flashes.
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  useIsomorphicLayoutEffect(() => {
    setDismissed(isAppCtaDismissed());
  }, []);

  if (dismissed === null || !showAppCta(answered, dismissed)) return null;

  return (
    <section
      aria-labelledby="get-the-app"
      className="rise mt-8 border-t border-ink-line pt-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="label text-signal">{GET_THE_APP.status}</p>
          <h2 id="get-the-app" className="mt-2 font-display text-2xl">
            Get the app
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            dismissAppCta();
            setDismissed(true);
          }}
          aria-label="dismiss get the app"
          className="label -mr-2 -mt-2 cursor-pointer p-2 text-muted transition-colors hover:text-fail"
        >
          ×
        </button>
      </div>
      <p className="mt-3 max-w-sm text-sm leading-relaxed text-muted">
        Your rating here counts in this browser only. The Android and iOS apps
        add an account and ranked play, so it follows you.
      </p>
      <ButtonLink
        href={GET_THE_APP.href}
        size="md"
        className="mt-5 inline-block"
        {...targetProps()}
      >
        {GET_THE_APP.action}
      </ButtonLink>
    </section>
  );
}

/** The profile's standing note: where progress lives, and where rank will. */
export function WhereProgressLives() {
  return (
    <p role="note" className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
      Your progress lives in this browser. Rank lives in the app,{" "}
      <Link
        href={GET_THE_APP.href}
        className="text-paper underline decoration-ink-line underline-offset-4 transition-colors hover:text-signal"
        {...targetProps()}
      >
        {GET_THE_APP.status}
      </Link>
      .
    </p>
  );
}
