"use client";

import Link from "next/link";
import { useConvex, useConvexAuth, useQuery } from "convex/react";
import type { ConvexReactClient } from "convex/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { api } from "../../convex/_generated/api";
import type { Question } from "@/lib/questions/schema";
import { loadBank, loadedBank, loadFallbackBank } from "@/lib/questions/fallback";
import type { LoadedBank } from "@/lib/questions/fallback";
import { isGradable } from "@/lib/questions/gradePick";
import { filterBank, firstQuestion } from "@/lib/quiz/core";
import { readDrawCache, writeDrawCache } from "@/lib/quiz/bankCache";
import { readFilter } from "@/lib/quiz/filter";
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

const PAGE = 20;

type DrawArgs = {
  excludeIds: string[];
  count: number;
  categories: string[];
  ratingHint: number;
};

async function drawPage(client: ConvexReactClient, args: DrawArgs) {
  return await client.query(api.questions.drawForPlay, args);
}

/** Extra pages to pull when a whole page is ahead of the local bank. */
const MAX_UNGRADABLE_PAGES = 3;

type DrawRow = {
  questionId: string;
  text: string;
  options: string[];
  category: string;
  difficulty: number;
  tags: string[];
  addedAt: string;
};

function toQuestion(q: DrawRow): Question {
  return {
    id: q.questionId,
    text: q.text,
    options: [...q.options] as [string, string, string, string],
    // Empty answer marks an online question awaiting server reveal.
    answer: "",
    category: q.category as Question["category"],
    tags: [...q.tags],
    difficulty: q.difficulty,
    explanation: "",
    source: { kind: "none" },
    answerAliases: [],
    status: "published" as const,
    addedAt: q.addedAt,
  };
}

/**
 * A page of drawn questions this device can grade, or null when the bank is
 * unavailable (nothing answer-free can be graded then, so nothing is shown).
 *
 * The first page and the bank load run in parallel (#91): the first paint waits
 * for the slower of the two, not their sum. Rows the bank has no identical copy
 * of (a question added or reworded since this bank was fetched) are dropped and
 * remembered, and when that empties a page the next one is drawn, a few times
 * over. An empty result therefore means the draw is spent, or that everything
 * left is ahead of this device's bank. The second case is "bank behind", not
 * "bank complete": the player is not done, their bank is stale, and the next
 * launch (the service worker refreshes `bank.json` in the background) picks the
 * new questions up. The run still ends with the "complete" frame for now, the
 * same as a spent draw; telling the two apart needs a UI decision (#37/#116).
 */
async function drawGradable(
  client: ConvexReactClient,
  args: DrawArgs,
  bankLoad: Promise<LoadedBank | null>,
  dropped: Set<string>,
): Promise<Question[] | null> {
  const { excludeIds } = args;
  const request = (): Promise<DrawRow[]> =>
    drawPage(client, { ...args, excludeIds: [...new Set([...excludeIds, ...dropped])] });
  // Both in flight before either is awaited.
  const [firstRows, bank] = await Promise.all([request(), bankLoad]);
  if (bank === null) return null;
  let rows = firstRows;
  for (let page = 0; ; page++) {
    const questions = rows.map(toQuestion);
    const gradable = questions.filter((q) => isGradable(q, bank));
    for (const q of questions) if (!isGradable(q, bank)) dropped.add(q.id);
    if (gradable.length > 0 || rows.length === 0 || page + 1 >= MAX_UNGRADABLE_PAGES) {
      return gradable;
    }
    rows = await request();
  }
}

/**
 * Plays from the published Convex questions table in pages (#25), not the
 * whole bank. First page excludes the done list (local + server when signed
 * in, so an existing account never replays its history on a fresh device);
 * top-ups exclude everything seen so far. Page loads transfer O(1) questions
 * regardless of bank size.
 *
 * Stale-while-revalidate (#31): the last draw snapshot is cached locally per
 * filter. Repeat visits paint the cached questions instantly (no skeleton),
 * then revalidate in the background and merge fresh rows. Only a true first
 * run with an empty cache blocks on the network.
 */
export function QuizFromConvex() {
  const client = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const serverCompleted = useQuery(
    api.answers.myCompleted,
    isAuthenticated ? {} : "skip",
  );
  const [filter] = useState<string[]>(() => readFilter());
  // Subscribed, not read once: a mid-session disconnect re-renders into the
  // fallback path, and a reconnect re-renders back into the live draw (which
  // then revalidates in the background). Server snapshot is always online, so
  // hydration matches by construction.
  const network = useSyncExternalStore(
    subscribeNetwork,
    getNetworkSnapshot,
    getNetworkServerSnapshot,
  );
  const offline = !network.online;
  // Null through hydration (matches the SSR skeleton), then painted from the
  // local snapshot in a layout effect: before paint, so repeat visits never
  // see the skeleton and never mismatch hydration.
  const [bank, setBank] = useState<Question[] | null>(null);
  const [initial, setInitial] = useState<Question | null>(null);
  const hadCache = useRef(false);
  // The versioned bank (#105) is what grades a pick on the device (#91), and it
  // is published separately from the draw: a returning player's copy can lag a
  // content update. `undefined` while it loads, `null` when unreachable. Drawn
  // questions it cannot grade are dropped before display, never shown and then
  // failed.
  const [localBank, setLocalBank] = useState<LoadedBank | null | undefined>(
    () => loadedBank() ?? undefined,
  );
  // Drawn ids this device cannot grade; excluded from every later draw.
  const ungradable = useRef(new Set<string>());
  // Bumped by Retry: reloads the bank and re-runs the draw.
  const [attempt, setAttempt] = useState(0);
  // Set once a draw has put questions on screen, so a late cache paint (the
  // bank and the draw resolve together) never replaces fresher questions.
  const drew = useRef(false);
  useEffect(() => {
    if (localBank !== undefined) return;
    let cancelled = false;
    void loadBank().then((loaded) => {
      if (!cancelled) setLocalBank(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [localBank]);
  const categories = useMemo(
    () => new Set(filter as Question["category"][]),
    [filter],
  );

  useIsomorphicLayoutEffect(() => {
    if (localBank === undefined || drew.current) return;
    const cached = readDrawCache(filter)?.filter((q) => isGradable(q, localBank));
    if (cached && cached.length > 0) {
      hadCache.current = true;
      setBank(cached);
      setInitial(firstQuestion(cached, Math.random));
    }
  }, [filter, localBank]);

  useEffect(() => {
    if (isAuthenticated && serverCompleted === undefined) return;
    let cancelled = false;
    // A disconnected Convex client does not reject a query, it parks it and
    // retries the connection forever — same trap as the top-up below. So an
    // offline boot must not even attempt the draw; it goes straight to the
    // cache-or-fallback path. (`navigator.onLine` can lie behind a captive
    // portal, in which case the draw hangs exactly like any networked app.
    // No timer: inventing our own notion of "too slow" would race the real
    // response on a merely bad connection.)
    const draw = offline
      ? Promise.reject(new Error("offline"))
      : drawGradable(client, {
          excludeIds: [
            ...new Set([...readProgress().completed, ...(serverCompleted ?? [])]),
          ],
          count: PAGE,
          categories: filter,
          ratingHint: readProgress().rating,
        }, loadBank(), ungradable.current);
    void draw
      .then((questions) => {
        // Null: the bank did not load. Nothing drawn can be graded, so show
        // nothing; the "couldn't load" frame below takes over, with Retry.
        if (cancelled || questions === null) return;
        if (questions.length === 0) {
          // Empty draw with a painted cache means the player is mid-game on
          // stale questions (done list grew since the snapshot): keep playing
          // the cache, the top-up path will page past it. Only an uncached
          // first run is truly empty.
          if (!hadCache.current) {
            setBank([]);
            setInitial(null);
          }
          return;
        }
        writeDrawCache(filter, questions);
        if (hadCache.current) {
          // Background revalidate: merge without swapping the live question.
          setBank((prev) => {
            if (!prev) return questions;
            const known = new Set(prev.map((q) => q.id));
            const fresh = questions.filter((q) => !known.has(q.id));
            return fresh.length > 0 ? [...prev, ...fresh] : prev;
          });
        } else {
          drew.current = true;
          setBank(questions);
          setInitial(firstQuestion(questions, Math.random));
        }
      })
      .catch(async () => {
        // Offline with cache: keep playing stale, the error is invisible.
        if (cancelled || hadCache.current) return;
        // The draw no longer waits for the bank, so it can fail before the
        // cache paint (which does) has happened. Wait for the bank, and if the
        // cache holds anything it can grade, leave it to that paint.
        const loaded = await loadBank();
        if (cancelled) return;
        if (readDrawCache(filter)?.some((q) => isGradable(q, loaded))) return;
        // Offline with no cache: the bundled content bank (#17) is the last
        // resort before the empty-bank frame. It answers from the same content
        // the server publishes from, filtered to the player's categories, and
        // the first chunk is written into the draw cache so the next cold boot
        // paints instantly and revalidates like any other cached draw.
        void loadFallbackBank().then((fallback) => {
          if (cancelled) return;
          const playable = filterBank(fallback, {
            seen: new Set(),
            categories: new Set(filter),
          });
          if (playable.length === 0) {
            setBank([]);
            return;
          }
          writeDrawCache(filter, playable.slice(0, 60));
          setBank(playable);
          setInitial(firstQuestion(playable, Math.random));
        });
      });
    return () => {
      cancelled = true;
    };
  }, [client, isAuthenticated, serverCompleted, filter, offline, attempt]);

  const topUp = useCallback(
    async (seen: Set<string>): Promise<Question[]> => {
      // Offline with the local bank spent: a disconnected Convex client does
      // not reject a query, it parks it and retries the connection forever, so
      // waiting on it means the player sits on "next" indefinitely. Report an
      // empty page instead and let the quiz end the run.
      if (offline) return [];
      // No bank, nothing drawable can be graded: do not spend a draw on it.
      if (!localBank) return [];

      const excludeIds = [
        ...new Set([...(serverCompleted ?? []), ...seen]),
      ].slice(-1000);
      const fresh = await drawGradable(client, {
        excludeIds,
        count: PAGE,
        categories: filter,
        ratingHint: readProgress().rating,
      }, Promise.resolve(localBank), ungradable.current);
      if (fresh === null) return [];
      setBank((prev) => {
        const next = !prev
          ? fresh
          : [...prev, ...fresh.filter((q) => !new Set(prev.map((p) => p.id)).has(q.id))];
        writeDrawCache(filter, next.slice(-60));
        return next;
      });
      return fresh;
    },
    [client, serverCompleted, filter, offline, localBank],
  );

  const retry = useCallback(() => {
    drew.current = false;
    setLocalBank(undefined);
    setAttempt((n) => n + 1);
  }, []);

  // The filter is fixed per mount: picking categories navigates client-side
  // back to `/`, which remounts with the fresh filter (no full reload).

  // Online, nothing on screen and the bank would not load (first visit with no
  // cache, a dead connection, the load timing out): every drawn question would
  // fail to grade, so say so instead of showing an empty-bank frame with
  // developer instructions. Offline keeps its own frame below.
  if (bank === null && localBank === null && !offline) {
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

  if (bank === null || (initial === null && bank.length > 0)) return <QuizSkeleton />;

  if (bank.length === 0) {
    const completed = readProgress().completed.length;
    // First run with no connection: the draw failed and there is no cached or
    // bundled snapshot. The standard copy below assumes an unpublished backend
    // ("run npx convex dev"), which is what a developer needs to hear — but a
    // player on a plane needs to hear that the app itself is fine.
    if (offline && completed === 0) {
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
          <p className="label text-muted">
            {completed > 0 ? "bank complete" : "empty bank"}
          </p>
          <h1 className="mt-3 font-display text-3xl">
            {completed > 0
              ? "Every question, answered right"
              : "Nothing published yet"}
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted">
            {completed > 0 ? (
              <Link
                href="/profile"
                className="label cursor-pointer text-muted transition-colors hover:text-signal"
              >
                see your done list →
              </Link>
            ) : (
              <>
                Run <span className="font-mono">npx convex dev</span> and then{" "}
                <span className="font-mono">npx tsx scripts/publish.mts</span> to sync
                the validated bank.
              </>
            )}
          </p>
        </main>
      </Shell>
    );
  }

  return <Quiz bank={bank} initial={initial!} onNeedMore={topUp} categories={categories} />;
}
