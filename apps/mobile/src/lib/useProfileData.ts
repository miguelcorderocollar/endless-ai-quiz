import { api } from "@convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { rememberProfile } from "./account";
import { convexClient } from "./backend";
import { localBank } from "./localBank";
import {
  getNetworkServerSnapshot,
  getNetworkSnapshot,
  startNetworkListener,
  subscribeNetwork,
} from "./network";
import { profileStore } from "./profileCache";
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
 * What it costs on the server (#64): the profile reads one `userProgress`
 * document (`progress.profile`: the chart series and the recent attempts), one
 * `userStats` and one histogram shard, however long the player's history. The
 * done list is not subscribed to at all: the device keeps it (`progress.completed`),
 * and `syncOnSignIn` replaces it once per session from `progress.doneIds`.
 * The question rows come from the bundled bank, not a subscription to the
 * server's list.
 *
 * Every query ends in `isAuthenticated ? {} : "skip"`: a guest makes zero
 * Convex calls (#222), which `src/lib/quiz/guestNoConvex.test.ts` enforces.
 */
export function useProfileData() {
  const local = usePersistedStore(progressStore);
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

  const identity = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const stats = useQuery(api.answers.myStats, isAuthenticated ? {} : "skip");
  // One document: the rating series and the last answers (newest first, at most 50).
  const progress = useQuery(api.progress.profile, isAuthenticated ? {} : "skip");
  const livePopulation = useQuery(api.stats.distribution, isAuthenticated ? {} : "skip");
  const liveHistory = progress?.history;
  const recent = progress?.recent;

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
      void client.mutation(api.answers.ensureStats, {}).catch(() => {});
    }
  }, [isAuthenticated, stats, client]);

  // The question rows behind the done list are the bundled bank: the app plays
  // from it (#106), so it is also what the profile resolves ids against, online
  // or not. No subscription to the server's list (#64).
  const questions = localBank();

  // Server truth when signed in, device truth when not. `myStats` is null
  // before a player's first answer, so fall back to the device numbers for a
  // fresh account rather than showing zeros next to a seeded rating.
  const rating = isAuthenticated ? (stats?.rating ?? local.rating) : local.rating;
  const answered = isAuthenticated ? (stats?.answered ?? local.answered) : local.answered;
  const correct = isAuthenticated ? (stats?.correct ?? local.correct) : local.correct;
  const bestStreak = isAuthenticated ? (stats?.bestStreak ?? 0) : 0;
  // The device's done list: guests build it by playing, a signed-in device has it replaced once per
  // session on sign-in (`syncOnSignIn`) and extended by every answer after.
  const doneList = local.completed;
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
   * Both sources arrive newest-first (the server list is newest first, the ring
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
