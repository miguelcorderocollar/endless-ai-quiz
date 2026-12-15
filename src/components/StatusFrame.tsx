import type { ReactNode } from "react";

/**
 * The end-state frame (#178): no connection, couldn't load, bank complete,
 * empty category. One layout so those screens cannot drift apart: a kicker, a
 * title, an optional paragraph and an optional action under it.
 */
export function StatusFrame({
  kicker,
  title,
  body,
  action,
  className = "pt-14",
}: {
  kicker: string;
  title: string;
  /** The paragraph under the title; it may carry its own link. */
  body?: ReactNode;
  /** The frame's button or link, placed under everything else. */
  action?: ReactNode;
  /** Top spacing: `pt-14` on its own page, tighter inside the quiz frame. */
  className?: string;
}) {
  return (
    <main className={`flex flex-1 flex-col ${className}`}>
      <p className="label text-muted">{kicker}</p>
      <h1 className="mt-3 font-display text-3xl">{title}</h1>
      {body ? (
        <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">{body}</p>
      ) : null}
      {action}
    </main>
  );
}
