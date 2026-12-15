import { ButtonLink } from "@/components/Button";
import { Shell } from "@/components/Skeletons";
import { StatusFrame } from "@/components/StatusFrame";

export const metadata = { title: "Not found | Endless AI" };

/**
 * Any address the app does not have (#68). Next's default was a black page in
 * Arial with no way back; this is the site's own frame, with the game one tap
 * away. Guest-only and self-contained like every other page.
 */
export default function NotFound() {
  return (
    <Shell showElo={false}>
      <StatusFrame
        kicker="404 · not found"
        title="No question lives here"
        body="This address does not lead anywhere in Endless AI. The quiz is still where you left it."
        action={
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
            <ButtonLink href="/" className="w-fit">
              back to the game
            </ButtonLink>
            <ButtonLink href="/categories" variant="secondary">
              pick a category →
            </ButtonLink>
          </div>
        }
      />
    </Shell>
  );
}
