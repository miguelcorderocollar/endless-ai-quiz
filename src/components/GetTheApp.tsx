"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";

import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import {
  APP_COMING_SOON_HREF,
  GET_THE_APP,
  dismissAppCta,
  isAppAvailable,
  isAppCtaDismissed,
  showAppCta,
} from "@/lib/web/getTheApp";
import { ButtonLink } from "./Button";

/**
 * The profile's "Get the app" (#117). Not shown at all until the app is out
 * (`GET_THE_APP.url`): then it appears once the player has answered ten
 * questions, put away for good by the ×. Before that it renders nothing and
 * never touches storage, so no dismiss state exists for an app nobody can get.
 * The web is guest-only, so this never offers an account here: it says what
 * the app adds and links to the store listing.
 *
 * It sits beside the install row, not instead of it. The reasoning per
 * platform is in #117.
 */
export function GetTheAppCta({ answered }: { answered: number }) {
  if (!isAppAvailable()) return null;
  return <AppCard answered={answered} />;
}

function AppCard({ answered }: { answered: number }) {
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
        href={GET_THE_APP.url as Route}
        size="md"
        className="mt-5 inline-block"
        target="_blank"
        rel="noopener noreferrer"
      >
        {GET_THE_APP.action}
      </ButtonLink>
    </section>
  );
}

/**
 * The profile's standing note: where progress lives, and where rank lives. The
 * one quiet mention of the app while it is not out; once it is, the card above
 * does the offering and the note just says where rank is.
 */
export function WhereProgressLives() {
  return (
    <p role="note" className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
      Your progress lives in this browser. Rank lives in the app
      {isAppAvailable() ? (
        "."
      ) : (
        <>
          ,{" "}
          <Link
            href={APP_COMING_SOON_HREF}
            className="text-paper underline decoration-ink-line underline-offset-4 transition-colors hover:text-signal"
          >
            coming soon
          </Link>
          .
        </>
      )}
    </p>
  );
}
