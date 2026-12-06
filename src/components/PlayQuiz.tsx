"use client";

import Link from "next/link";
import { useConvexAuth, useQuery } from "convex/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { api } from "../../convex/_generated/api";
import type { Question } from "@/lib/questions/schema";
import { loadBank, loadedBank } from "@/lib/questions/bankClient";
import type { LoadedBank } from "@/lib/questions/bankClient";
import { firstQuestion } from "@/lib/quiz/core";
import { purgeLegacyDrawCaches } from "@/lib/web/bankCache";
import { readFilter } from "@/lib/web/filter";
import { bankHasQuestions, playableBank } from "@/lib/quiz/localDraw";
import { quizSession } from "@/lib/web/session";
import { readProgress } from "@/lib/progress";
import {
  getNetworkServerSnapshot,
  getNetworkSnapshot,
  subscribeNetwork,
} from "@/lib/pwa/network";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import { Quiz } from "./Quiz";
import { QuizSkeleton, Shell } from "./Skeletons";

export { Shell };

/**
 * Plays from the versioned local bank (#105) and nothing else (#67, architecture
 * section 2). The bank is drawn through the shared core, minus the done list and
 * inside the category filter (`playableBank`), so online and offline, a first
 * visit and a return visit are one path: there is no Convex draw, no top-up and
 * no draw cache to replay a finished question, serve a stale answer or hold a
 * row an older schema wrote.
 *
 * The bank is fetched once per page load and kept for it, so a deploy mid-session
 * never swaps questions under a player; the service worker refreshes
 * `/bank.json` in the background and the next launch plays the newer one, with
 * corrected and removed questions already applied. The done list is read when the
 * run starts. For a guest it is the local progress, validated on read. A signed-in
 * player's server list is merged in until #116 removes accounts from the web;
 * that is the only Convex read left here, and it is skipped for a guest.
 */
export function PlayQuiz() {
  const { isAuthenticated, isLoading: authLoading } = useConvexAuth();
  const serverCompleted = useQuery(
    api.answers.myCompleted,
    isAuthenticated ? {} : "skip",
  );
  const [filter] = useState<string[]>(() => readFilter());
  // Subscribed, not read once: the frames below depend on it, and a reconnect
  // re-renders from "no connection" into the retryable frame.
  const network = useSyncExternalStore(
    subscribeNetwork,
    getNetworkSnapshot,
    getNetworkServerSnapshot,
  );
  const offline = !network.online;
  // The bank: `undefined` while it loads, `null` when unreachable. Seeded from
  // the page-load cache so a client-side return never shows a skeleton.
  const [localBank, setLocalBank] = useState<LoadedBank | null | undefined>(
    () => loadedBank() ?? undefined,
  );
  // Null through hydration (matches the SSR skeleton), then set from the bank in
  // a layout effect: before paint, so a return visit never sees the skeleton and
  // never mismatches hydration.
  const [playable, setPlayable] = useState<Question[] | null>(null);
  const [initial, setInitial] = useState<Question | null>(null);
  // Bumped by Retry: reloads the bank and starts the run again.
  const [attempt, setAttempt] = useState(0);
  const categories = useMemo(
    () => new Set(filter as Question["category"][]),
    [filter],
  );
  // A signed-in player's server done list is awaited, and so is the auth state
  // that says whether there is one, so the first question is never a
  // server-done one. Never while offline: a disconnected Convex client parks
  // both forever.
  const waitingForServer =
    !offline && (authLoading || (isAuthenticated && serverCompleted === undefined));

  useEffect(() => {
    purgeLegacyDrawCaches();
  }, []);

  useEffect(() => {
    if (localBank !== undefined) return;
    let cancelled = false;
    void loadBank().then((loaded) => {
      if (!cancelled) setLocalBank(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [localBank, attempt]);

  useIsomorphicLayoutEffect(() => {
    if (!localBank || waitingForServer) return;
    const filterKey = [...categories].sort().join(",");
    const session = quizSession.current;
    const next = playableBank(localBank.questions, {
      done: [...readProgress().completed, ...(serverCompleted ?? [])],
      categories,
      keepId: session?.filterKey === filterKey ? session.currentId : null,
    });
    // The draw skips a question whose answer cannot be decoded (#194), so it can
    // find nothing in a pool that is not empty. That is the same end as a pool
    // of done questions ("bank complete"), not a first question still loading.
    const first = firstQuestion(next, Math.random);
    setPlayable(first === null ? [] : next);
    setInitial(first);
    // Runs again when the bank loads, the run restarts, or `waitingForServer`
    // flips (a server list that lands after an offline start, or auth settling
    // late). That recomputes `playable` and `initial`, but `Quiz` keeps the
    // question on screen in its own state and reads only `bank` afterwards, so
    // the player's current question does not change; later draws do skip the
    // newly known done ids.
  }, [localBank, waitingForServer, attempt, categories]);

  const retry = useCallback(() => {
    setPlayable(null);
    setInitial(null);
    setLocalBank(undefined);
    setAttempt((n) => n + 1);
  }, []);

  // The filter is fixed per mount: picking categories navigates client-side
  // back to `/`, which remounts with the fresh filter (no full reload).

  // The bank would not load (first visit with no cached copy, a dead
  // connection, the load timing out): nothing can be drawn or graded.
  if (localBank === null) {
    // Offline the player needs to hear the app itself is fine; the service
    // worker keeps the bank after one online visit.
    if (offline) {
      return (
        <Shell>
          <main className="flex flex-1 flex-col pt-14">
            <p className="label text-muted">no connection</p>
            <h1 className="mt-3 font-display text-3xl">Nothing saved here yet</h1>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
              The quiz lives on this device after one visit with a connection.
              Connect once and it keeps working without one.
            </p>
          </main>
        </Shell>
      );
    }
    return (
      <Shell>
        <main className="flex flex-1 flex-col pt-14">
          <p className="label text-muted">couldn&rsquo;t load</p>
          <h1 className="mt-3 font-display text-3xl">Couldn&rsquo;t load the questions</h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
            The question bank did not come through. Check your connection and try
            again.
          </p>
          <button
            type="button"
            onClick={retry}
            className="label mt-8 w-fit cursor-pointer border border-signal bg-signal px-6 py-3 text-ink transition-colors hover:bg-paper hover:border-paper"
          >
            retry
          </button>
        </main>
      </Shell>
    );
  }

  if (playable === null || (initial === null && playable.length > 0)) return <QuizSkeleton />;

  if (playable.length === 0) {
    // Decided from the bank, not from the done list (which may be elsewhere:
    // other categories, or the server): the filter matches questions, so
    // everything in it is done; it matches none, so the category is empty.
    const complete = bankHasQuestions(localBank!.questions, categories);
    return (
      <Shell>
        <main className="flex flex-1 flex-col pt-14">
          <p className="label text-muted">
            {complete ? "bank complete" : "empty bank"}
          </p>
          <h1 className="mt-3 font-display text-3xl">
            {complete
              ? "Every question, answered right"
              : "Nothing in these categories yet"}
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
            {complete ? (
              <Link
                href="/profile"
                className="label cursor-pointer text-muted transition-colors hover:text-signal"
              >
                see your done list →
              </Link>
            ) : (
              <Link
                href="/categories"
                className="label cursor-pointer text-muted transition-colors hover:text-signal"
              >
                pick other categories →
              </Link>
            )}
          </p>
        </main>
      </Shell>
    );
  }

  return <Quiz bank={playable} initial={initial!} categories={categories} />;
}
