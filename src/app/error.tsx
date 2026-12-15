"use client";

import { useEffect } from "react";

import { Button, ButtonLink } from "@/components/Button";
import { Shell } from "@/components/Skeletons";
import { StatusFrame } from "@/components/StatusFrame";

/**
 * A render error anywhere under the root layout (#68). Without it React
 * unmounts the tree and the player sees a white screen. Progress lives in
 * this browser's storage, not in the tree, so the copy can say nothing was
 * lost; "try again" re-renders the segment, and the game link is a way out
 * when the error comes back.
 */
export default function ErrorPage({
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
    <Shell showElo={false}>
      <StatusFrame
        kicker="something broke"
        title="This screen hit an error"
        body={
          <>
            Your progress is saved on this device and nothing was lost. Try again,
            or go back to the game.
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
            <ButtonLink href="/" variant="secondary">
              back to the game →
            </ButtonLink>
          </div>
        }
      />
    </Shell>
  );
}
