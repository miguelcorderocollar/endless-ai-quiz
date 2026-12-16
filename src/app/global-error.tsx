"use client";

import { useEffect } from "react";

import { Button } from "@/components/Button";
import { StatusFrame } from "@/components/StatusFrame";
import { FONT_VARIABLES } from "./fonts";
import "./globals.css";

/**
 * The last boundary (#68): an error in the root layout itself, where
 * `error.tsx` cannot help because it renders inside that layout. It replaces
 * the whole document, so it brings its own `<html>`, fonts and styles, and it
 * leans on nothing the broken layout might own: no progress store, no
 * client-side navigation. "back to the game" is a full page load on purpose.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en" className={FONT_VARIABLES}>
      <body className="min-h-dvh antialiased">
        <div className="frame-x frame-t frame-b relative z-2 mx-auto flex min-h-dvh w-full max-w-2xl flex-col">
          <header className="flex h-masthead shrink-0 items-center border-b border-ink-line sm:h-16">
            <span className="font-display text-brand sm:text-brand-wide">
              Endless <span className="text-signal">AI</span>
            </span>
          </header>
          <StatusFrame
            kicker="something broke"
            title="Endless AI hit an error"
            body={
              <>
                Your progress is saved on this device and nothing was lost. Try
                again, or reload the game.
                {error.digest ? (
                  <span className="label mt-3 block text-muted/60">ref {error.digest}</span>
                ) : null}
              </>
            }
            action={
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
                <Button onClick={reset} className="w-fit">
                  try again
                </Button>
                {/* A full load, not a client navigation through the layout
                    that just failed. */}
                {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the router lives in the broken layout */}
                <Button variant="secondary" onClick={() => window.location.assign("/")}>
                  reload the game →
                </Button>
              </div>
            }
          />
        </div>
      </body>
    </html>
  );
}
