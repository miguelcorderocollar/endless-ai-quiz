import Link from "next/link";

import { displayRating } from "@/lib/quiz/elo";
import type { SavedProgress } from "@/lib/quiz/progress";
import { ButtonLink } from "./Button";

/**
 * The header of every screen: the wordmark, and on the quiz the local Elo,
 * categories and profile. One component for the quiz, its loading frame and
 * the other pages (`Shell`), so the row cannot differ between them and the
 * swap from skeleton to question does not move anything.
 *
 * 48 px tall on a phone (#148): the wordmark is the brand, not the content, so
 * it gives its height to the question. Each link is drawn small and carries a
 * 44 px touch area (`hit`).
 */
export function Masthead({
  progress,
  showNav = true,
}: {
  progress: SavedProgress;
  /** The Elo, categories and profile links; off on the pages they lead to. */
  showNav?: boolean;
}) {
  return (
    <header className="flex h-masthead shrink-0 items-center justify-between border-b border-ink-line sm:h-16">
      <span className="font-display text-brand sm:text-brand-wide">
        <Link href="/" aria-label="back to the game" className="hit">
          Endless <span className="text-signal">AI</span>
        </Link>
      </span>
      {showNav ? (
        <div className="flex items-center gap-5">
          <span className="label text-muted">
            elo <span className="ml-1.5 text-body-sm tracking-normal text-paper">{displayRating(progress.rating)}</span>
          </span>
          <ButtonLink href="/categories" variant="secondary">
            cats
          </ButtonLink>
          <Link
            href="/profile"
            aria-label="profile and settings"
            className="hit text-muted transition-colors hover:text-signal"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </Link>
        </div>
      ) : null}
    </header>
  );
}
