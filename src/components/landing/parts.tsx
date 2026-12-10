import Link from "next/link";
import type { ReactNode } from "react";

import { COPY } from "@/lib/landing/copy";
import { ButtonLink } from "../Button";

/**
 * The pieces all three landing directions share: the wordmark bar, the one
 * call to action, and the footer. A direction owns its layout and nothing else.
 */

export type Direction = "a" | "b" | "c";

/** Secondary text on the landing: lighter than `text-muted`, for full sentences. */
export const SOFT = "text-paper/65";

/**
 * The wordmark, and nothing to click beside it: the page has one action. On a
 * `/landing/<direction>` route it also carries the reviewer's switcher, which
 * `/landing` itself never shows.
 */
export function LandingBar({ review }: { review?: Direction }) {
  return (
    <header className="flex items-center justify-between border-b border-ink-line py-4">
      <span className="font-display text-2xl tracking-tight">
        Endless <span className="text-signal">AI</span>
      </span>
      {review ? (
        <nav aria-label="design directions" className="label flex items-center gap-3 text-muted">
          <span className="hidden sm:inline">direction</span>
          {(["a", "b", "c"] as const).map((d) => (
            <Link
              key={d}
              href={`/landing/${d}`}
              aria-current={d === review ? "page" : undefined}
              className={`px-1 py-1 transition-colors hover:text-signal ${d === review ? "text-signal" : ""}`}
            >
              {d}
            </Link>
          ))}
        </nav>
      ) : null}
    </header>
  );
}

/** The primary action, with the reassurance line that removes the last doubt. */
export function PlayCta({ className = "" }: { className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-5 gap-y-3 ${className}`}>
      <ButtonLink href="/">{COPY.cta}</ButtonLink>
      <span className="label text-muted">{COPY.reassurance}</span>
    </div>
  );
}

export function LandingFooter() {
  const link = "transition-colors hover:text-signal";
  return (
    <footer className="label mt-20 flex flex-wrap gap-x-6 gap-y-2 border-t border-ink-line pt-5 text-muted">
      <span>{COPY.footer.by}</span>
      <a href={COPY.footer.sourceHref} className={link}>
        {COPY.footer.source}
      </a>
      <Link href="/privacy" className={link}>
        {COPY.footer.privacy}
      </Link>
    </footer>
  );
}

/** The page frame: safe areas, the bar, the footer. `wide` is the desktop measure. */
export function LandingFrame({
  review,
  wide = "max-w-5xl",
  className = "",
  children,
}: {
  review?: Direction;
  wide?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`frame-x frame-t frame-b mx-auto flex min-h-dvh w-full flex-col ${wide} ${className}`}>
      <LandingBar review={review} />
      <main className="flex-1">{children}</main>
      <LandingFooter />
    </div>
  );
}
