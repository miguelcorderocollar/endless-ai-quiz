import { formatCount } from "@/lib/firstRun";
import { BANK_SIZE } from "@/lib/questions/bankSize";

/**
 * The one line a link visitor needs before the first question: what this is,
 * and that nothing is asked of them. Inline above the question, not a modal or
 * a splash, so the game is already on screen. Shown while `answered === 0`,
 * on the loading skeleton and again above the first question.
 */
export function FirstRunIntro({ ghost = false }: { ghost?: boolean }) {
  return (
    // `ghost` is the invisible copy the loading frame uses to hold the intro's
    // height; only the real one is addressable.
    <div
      className="mt-2 mb-1 border-l-2 border-signal pl-4"
      data-testid={ghost ? undefined : "first-run-intro"}
    >
      <p className="text-[0.95rem] leading-snug text-paper">
        An endless quiz about AI. Four options, no timer, no sign-up.
      </p>
      {BANK_SIZE !== null ? (
        <p className="label mt-2 text-muted">{formatCount(BANK_SIZE)} questions</p>
      ) : null}
    </div>
  );
}
