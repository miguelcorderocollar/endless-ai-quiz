import { useConvexAuth, useQuery } from "convex/react";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { Question } from "@shared/lib/questions/schema";

import { rememberProfile } from "./account";
import {
  ensureStats as ensureStatsRef,
  history as historyRef,
  list as listRef,
  me as meRef,
  myCompleted as myCompletedRef,
  myRecent as myRecentRef,
  myStats as myStatsRef,
  population as populationRef,
} from "./api";
import { convexClient } from "./backend";
import { toQuestions } from "./bank";
import { localBank } from "./localBank";
import {
  getNetworkServerSnapshot,
  getNetworkSnapshot,
  startNetworkListener,
  subscribeNetwork,
} from "./network";
import { listCacheStore, profileStore, writeListCache } from "./profileCache";
import { hydrateProgress, progressStore } from "./progress";
import { historyStore, populationStore, writeHistory, writePopulation } from "./statsCache";
import { usePersistedStore } from "./usePersistedStore";

/**
 * Everything the profile reads (#185): the queries, their snapshot caches and
 * the two sources of truth, so the screen only composes sections.
 *
 * Which source wins depends on sign-in state. A guest sees device-local totals,
 * because that is all they have (#2: guests play instantly, local Elo only). A
 * signed-in player sees the materialized server rollup (#34), the same numbers
 * the web shows and the ones that follow you between devices; the device cache
 * is reconciled to them on sign-in by `account.ts`, so the two agree anyway.
 * Reading the local values while signed in would be a lie the moment you used
 * two phones, so the branch is explicit.
 *
 * Every query ends in `isAuthenticated ? {} : "skip"`: a guest makes zero
 * Convex calls (#222), which `src/lib/quiz/guestNoConvex.test.ts` enforces.
 */
export function useProfileData() {
  const local = usePersistedStore(progressStore);
  const cachedList = usePersistedStore(listCacheStore);
  const cachedProfile = usePersistedStore(profileStore);
  const { isAuthenticated, isLoading } = useConvexAuth();
  const client = convexClient();

  // Offline, Convex auth and every query hang instead of failing — auth never
  // settles and the hooks stay `undefined` until the socket connects. The web
  // page treats offline as settled and lets device-local progress carry the
  // screen; this subscribes to the same condition so a signed-in player on a
  // plane gets their chart frame and done list instead of skeletons.
  useEffect(() => {
    startNetworkListener();
  }, []);
  const online = useSyncExternalStore(
    subscribeNetwork,
    getNetworkSnapshot,
    getNetworkServerSnapshot,
  ).online;
  const offline = !online;

  const identity = useQuery(meRef, isAuthenticated ? {} : "skip");
  const stats = useQuery(myStatsRef, isAuthenticated ? {} : "skip");
  const completed = useQuery(myCompletedRef, isAuthenticated ? {} : "skip");
  const liveHistory = useQuery(historyRef, isAuthenticated ? {} : "skip");
  const livePopulation = useQuery(populationRef, isAuthenticated ? {} : "skip");
  const bank = useQuery(listRef, isAuthenticated ? {} : "skip");
  // The server's recent attempts (newest first, capped at 100 by the query).
  const recent = useQuery(myRecentRef, isAuthenticated ? {} : "skip");

  // Stale-while-revalidate for the two chart queries: the mirrors paint on
  // the first frame so a revisit never goes black-then-chart, and the live
  // values overwrite them (and the disk) when they land. Skeletons are only
  // for a true first run with nothing cached.
  const cachedHistory = usePersistedStore(historyStore);
  const cachedPopulation = usePersistedStore(populationStore);
  const history = liveHistory ?? cachedHistory;
  const population = livePopulation ?? cachedPopulation;

  useEffect(() => {
    if (liveHistory && liveHistory.length > 0) writeHistory(liveHistory);
  }, [liveHistory]);
  useEffect(() => {
    if (livePopulation) writePopulation(livePopulation);
  }, [livePopulation]);

  useEffect(() => {
    void hydrateProgress();
  }, []);

  // Remember the last signed-in identity, so the profile header paints the name
  // on the next launch instead of a blank for the length of a query.
  useEffect(() => {
    if (identity) rememberProfile(identity);
  }, [identity]);

  // Signed in with events but no rollup: build it on demand, so the profile
  // never shows device-only totals while authenticated.
  useEffect(() => {
    if (isAuthenticated && stats === null && client) {
      void client.mutation(ensureStatsRef, {}).catch(() => {});
    }
  }, [isAuthenticated, stats, client]);

  // The bank, for the done list. The query first, the AsyncStorage snapshot
  // while it lands, and the bundled bank if neither is here — which is the
  // offline case, and the reason the app can show a done list on a plane.
  //
  // Parsing is memoised on `bank` alone and the cache write is an effect, which
  // is the only shape that works here. Writing inside the memo looks
  // equivalent and is not: `toQuestions` returns a *new* array every call, so
  // writing it replaces the cached list with a fresh identity, which
  // re-renders the `useSyncExternalStore` that owns it, which changes the memo's
  // input, which recomputes, which writes again. The result is an unbounded
  // render loop: the screen paints its first frame and then never responds to
  // anything again, because React is too busy retrying it. The web puts the
  // same write in an effect for the same reason.
  const liveBank = useMemo(() => (bank ? toQuestions(bank) : null), [bank]);
  const questions: Question[] =
    liveBank && liveBank.length > 0 ? liveBank : (cachedList ?? localBank());

  useEffect(() => {
    if (liveBank) writeListCache(liveBank);
  }, [liveBank]);

  // Server truth when signed in, device truth when not. `myStats` is null
  // before a player's first answer, so fall back to the device numbers for a
  // fresh account rather than showing zeros next to a seeded rating.
  const rating = isAuthenticated ? (stats?.rating ?? local.rating) : local.rating;
  const answered = isAuthenticated ? (stats?.answered ?? local.answered) : local.answered;
  const correct = isAuthenticated ? (stats?.correct ?? local.correct) : local.correct;
  const bestStreak = isAuthenticated ? (stats?.bestStreak ?? 0) : 0;
  const doneList = isAuthenticated ? (completed ?? local.completed) : local.completed;
  const anonymous = identity?.isAnonymous ?? cachedProfile?.isAnonymous ?? false;
  const displayMe = identity ?? cachedProfile;
  const name = displayMe?.displayName ?? displayMe?.handle ?? null;
  const guest = !isAuthenticated || anonymous;
  const guestSettled = !isLoading && !isAuthenticated;
  // Offline, auth never settles: `isLoading` stays true and the identity query
  // hangs, so gating the header on loading alone would leave a signed-in
  // player looking at a blank header for the whole flight. The web treats
  // offline as settled — a cached identity renders, otherwise the guest frame —
  // and this mirrors it exactly.
  const mePending = isAuthenticated && identity === undefined;
  const headerPending = !offline && (isLoading || mePending) && !displayMe;
  const showGuest = isLoading ? !displayMe || anonymous : guest;

  /**
   * Recent attempts, oldest first — the order they happened in, which is what
   * the done list is sorted by. Signed in it is the server event stream (so it
   * crosses devices); a guest it is the device-local ring.
   *
   * Both sources arrive newest-first (`myRecent` is `.order("desc")`, the ring
   * is stored oldest-first), so each is flipped here before the outer reverse,
   * exactly like the web page, and `buildDoneList` gets record order.
   *
   * While the server stream is still loading (`recent === undefined`), use an
   * empty array rather than the device ring: the web does `(serverRecent ??
   * [])` for the same reason, so a signed-in player never flashes
   * device-local misses that the server is about to contradict.
   */
  const attempts = useMemo(() => {
    const source = isAuthenticated
      ? (recent ?? []).map((r) => ({ id: r.questionId, correct: r.correct }))
      : local.recent
          .slice()
          .reverse()
          .map((r) => ({ id: r.id, correct: r.correct }));
    return source.reverse();
  }, [isAuthenticated, recent, local.recent]);

  return {
    client,
    isAuthenticated,
    offline,
    stats,
    history,
    population,
    questions,
    rating,
    answered,
    correct,
    bestStreak,
    doneList,
    attempts,
    anonymous,
    displayMe,
    name,
    guest,
    guestSettled,
    headerPending,
    showGuest,
  };
}

export type ProfileData = ReturnType<typeof useProfileData>;
