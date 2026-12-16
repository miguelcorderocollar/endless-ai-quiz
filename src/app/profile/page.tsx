"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import { displayRating } from "@/lib/quiz/elo";
import {
  getProgressSnapshot,
  getProgressServerSnapshot,
  hydrateProgress,
  subscribeProgress,
} from "@/lib/progress";
import { readListCache, writeListCache } from "@/lib/web/bankCache";
import { retireLegacyAccount } from "@/lib/web/legacyAccount";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import type { Question } from "@/lib/questions/schema";
import { loadBank } from "@/lib/questions/bankClient";
import { DoneList } from "@/components/DoneList";
import { GetTheAppCta, WhereProgressLives } from "@/components/GetTheApp";
import { InstallRow } from "@/components/InstallPrompt";
import { SettingsSection } from "@/components/SettingsSection";
import { DoneListSkeleton, Shell } from "@/components/Skeletons";

/**
 * The web profile is local only (#116, docs/architecture.md section 3): the
 * Elo, streak and done list in this browser, read from localStorage. No account,
 * no sign-in and no Convex call. A player who signed in here before is told
 * their account lives in the app now; their data stays in Convex untouched,
 * and the leftover credentials are removed here (`retireLegacyAccount`).
 */
export default function ProfilePage() {
  const [bank, setBank] = useState<Question[] | undefined>();
  useEffect(() => {
    let cancelled = false;
    void loadBank().then((loaded) => {
      if (!cancelled) setBank(loaded?.questions ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const progress = useSyncExternalStore(
    subscribeProgress,
    getProgressSnapshot,
    getProgressServerSnapshot,
  );

  // Null through hydration (matches SSR), populated pre-paint (#31).
  const [cachedList, setCachedList] = useState<Question[] | null>(null);
  const [hadAccount, setHadAccount] = useState(false);
  useIsomorphicLayoutEffect(() => {
    setCachedList(readListCache());
    setHadAccount(retireLegacyAccount());
  }, []);

  useEffect(() => {
    hydrateProgress();
  }, []);

  const questions: Question[] = bank && bank.length > 0 ? bank : cachedList ?? [];
  const bankReady = bank !== undefined || cachedList !== null;

  useEffect(() => {
    if (bank && bank.length > 0) writeListCache(bank);
  }, [bank]);

  // Oldest first: the done list is sorted by record order. The ring is
  // already newest-last.
  const attempts = progress.recent.map((r) => ({ id: r.id, correct: r.correct }));

  return (
    <Shell showElo={false}>
      <main className="flex flex-1 flex-col pt-6">
        <p className="label text-muted">profile</p>
        <h1 className="mt-2 font-display text-title">Playing as guest</h1>
        <WhereProgressLives />
        {hadAccount ? (
          <p role="note" className="mt-3 max-w-sm text-body-sm text-paper">
            Your account lives in the app now. Everything it recorded is kept
            there; this browser keeps playing as a guest.
          </p>
        ) : null}

        <div className="mt-8 border-t border-ink-line pt-6">
          <p className="label text-muted">elo rating</p>
          <p className="mt-2 font-display text-stat sm:text-stat-wide">
            {displayRating(progress.rating)}
          </p>
          <p className="label mt-4 text-muted">
            {progress.answered} answered · streak {progress.streak} · this browser only
          </p>
        </div>

        <GetTheAppCta answered={progress.answered} />

        <div className="mt-8 border-t border-ink-line pt-6">
          <p className="label text-muted">done</p>
          {!bankReady ? (
            <DoneListSkeleton />
          ) : (
            <div className="mt-2">
              <DoneList
                bank={questions}
                completedIds={progress.completed}
                attempts={attempts}
                correct={progress.correct}
                answered={progress.answered}
                total={questions.length}
              />
            </div>
          )}
        </div>

        <SettingsSection />

        <Link href="/privacy" className="label hit mt-8 w-fit text-muted hover:text-signal">
          privacy notice
        </Link>
        <InstallRow />

        <Link
          href="/"
          className="label hit mt-10 w-fit cursor-pointer text-muted transition-colors hover:text-signal"
        >
          ← keep playing
        </Link>
      </main>
    </Shell>
  );
}
