import { router } from "expo-router";
import { useMemo, useState } from "react";

import { usePrefersReducedMotion } from "@/components/rise";
import { EmptyFilter, Exhausted, ErrorPanel } from "@/components/quiz/QuizEndStates";
import { QuizFrame } from "@/components/quiz/QuizFrame";
import { QuizSession } from "@/components/quiz/QuizSession";
import { localBank } from "@/lib/localBank";
import { startRun, type Run } from "@/lib/playRun";
import { filterStore, getProgress, progressStore } from "@/lib/progress";
import { usePersistedStore } from "@/lib/usePersistedStore";
import { filterKey as filterKeyOf } from "@shared/lib/quiz/session";
import type { CategoryKey } from "@shared/lib/questions/categories";

/**
 * The quiz plays from the bundled bank and nothing else (#106, architecture
 * section 2): no Convex draw, no top-up, no wait. The layout holds the splash
 * until progress and the bank are hydrated, so the first question is drawn in
 * the first render, offline or not. Signed in, a pick still goes through the
 * outbox so the server re-grades it; only the draw is local.
 *
 * Keyed by the filter: a new category filter is a new run, like the web's.
 */
export default function QuizScreen() {
  const filter = usePersistedStore(filterStore);
  return <Play key={filterKeyOf(filter)} filter={filter} />;
}

function Play({ filter }: { filter: CategoryKey[] }) {
  const reduceMotion = usePrefersReducedMotion();
  const progress = usePersistedStore(progressStore);
  const categories = useMemo(() => new Set<CategoryKey>(filter), [filter]);

  // The run is fixed at mount: the done list and bank it started from stay put,
  // so an answer mid-run never reshuffles what is left. A bank that fails to
  // parse throws here and lands in the error panel below.
  const [startup] = useState<{ run: Run } | { error: string }>(() => {
    try {
      return {
        run: startRun(localBank(), {
          done: getProgress().completed,
          categories,
          random: Math.random,
        }),
      };
    } catch (cause) {
      return {
        error: cause instanceof Error ? cause.message : "The bank would not load",
      };
    }
  });

  if ("error" in startup) {
    return (
      <QuizFrame rating={progress.rating}>
        <ErrorPanel message={startup.error} onRetry={() => router.replace("/")} />
      </QuizFrame>
    );
  }
  const { run } = startup;
  return (
    <QuizFrame rating={progress.rating}>
      {run.status === "playing" ? (
        <QuizSession
          playable={run.playable}
          categories={categories}
          initial={run.state}
          reduceMotion={reduceMotion}
        />
      ) : run.status === "complete" ? (
        <Exhausted />
      ) : (
        <EmptyFilter />
      )}
    </QuizFrame>
  );
}
