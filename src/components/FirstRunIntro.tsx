import { formatCount } from "@/lib/firstRun";

/**
 * The one line a link visitor needs before the first question: what this is,
 * and that nothing is asked of them. Inline above the question, not a modal or
 * a splash, so the game is already on screen. Shown while `answered === 0`,
 * on the loading skeleton and again above the first question.
 */
export function FirstRunIntro({ bankSize }: { bankSize: number | null }) {
  return (
    <div className="mt-2 mb-1 border-l-2 border-signal pl-4" data-testid="first-run-intro">
      <p className="text-[0.95rem] leading-snug text-paper">
        An endless quiz about AI. Four options, no timer, no sign-up.
      </p>
      {bankSize !== null && bankSize > 0 ? (
        <p className="label mt-2 text-muted">{formatCount(bankSize)} questions</p>
      ) : null}
    </div>
  );
}
