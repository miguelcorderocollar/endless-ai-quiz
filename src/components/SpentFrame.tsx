import { CATEGORIES, type CategoryKey } from "@/lib/questions/categories";
import type { Question } from "@/lib/questions/schema";
import { restLeftOutside } from "@/lib/quiz/localDraw";
import { Button, ButtonLink } from "./Button";
import { StatusFrame } from "./StatusFrame";

/**
 * The end of the questions (#68). Two different ends, so two different
 * screens: the whole bank answered right, or every question inside the
 * category filter answered right while the rest of the bank still waits. They
 * used to share "Every question, answered right", which told a player with a
 * one-category filter that they had finished the quiz.
 *
 * Shown before the run (PlayQuiz, nothing left to draw) and at the end of one
 * (Quiz, the last question answered), so both read the same. A filter whose
 * questions are done while the rest of the bank is done too is the whole bank
 * complete: "play everything" would only land on the same screen.
 */
export function SpentFrame({
  bank,
  categories,
  done,
  onPlayEverything,
  className,
}: {
  /** The whole loaded bank, not the filtered draw: what lies outside the filter. */
  bank: readonly Question[];
  /** The filter the run played inside; empty for the whole bank. */
  categories: ReadonlySet<CategoryKey>;
  /** Ids answered right (the local done list). */
  done: readonly string[];
  /** Clears the filter and plays the whole bank. */
  onPlayEverything: () => void;
  className?: string;
}) {
  if (!restLeftOutside(bank, categories, done)) {
    return (
      <StatusFrame
        className={className}
        kicker="bank complete"
        title="Every question, answered right"
        body="That is the whole bank. New questions arrive with updates, so check back soon."
        action={
          <ButtonLink href="/profile" className="mt-8 w-fit">
            see your done list
          </ButtonLink>
        }
      />
    );
  }

  // Only the filtered categories the bank holds questions in: a picked but
  // empty category was not "answered right", so it is not counted or named.
  const held = new Set(bank.map((q) => q.category));
  const labels = CATEGORIES.filter((c) => categories.has(c.key) && held.has(c.key)).map(
    (c) => c.label,
  );
  const one = labels.length === 1;
  return (
    <StatusFrame
      className={className}
      kicker={one ? "category complete" : "categories complete"}
      title={
        one
          ? `Every ${labels[0]} question, answered right`
          : `All ${labels.length} categories, answered right`
      }
      body={`${one ? "" : `${labels.join(", ")}: done. `}The rest of the bank still has questions for you. Play everything, or pick other categories.`}
      action={
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <Button onClick={onPlayEverything} className="w-fit">
            play everything
          </Button>
          <ButtonLink href="/categories" variant="secondary">
            pick other categories →
          </ButtonLink>
        </div>
      }
    />
  );
}
