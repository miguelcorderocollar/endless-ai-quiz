"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { CATEGORIES } from "@/lib/questions/categories";
import { accuracyByCategory, localCategoryRows } from "@/lib/quiz/categoryAccuracy";
import { loadBank, loadedBank, type LoadedBank } from "@/lib/questions/bankClient";
import {
  getProgressServerSnapshot,
  getProgressSnapshot,
  hydrateProgress,
  subscribeProgress,
} from "@/lib/progress";
import { readFilter, writeFilter } from "@/lib/web/filter";
import { useIsomorphicLayoutEffect } from "@/lib/useIsomorphicLayoutEffect";
import { Button, SIGNAL_FILL } from "@/components/Button";
import { Shell } from "@/components/Skeletons";

/**
 * Fun-mode filter (#12): pick 1+ categories, the stream stays inside them.
 * Filtered answers are scored like any other and move the local Elo; the copy
 * says so (#68) rather than promising an unrated mode the web does not have.
 * Per-category accuracy bars show where
 * you're strong and where you're not. Everything is computed on the device from
 * the local bank and progress: the web makes no Convex call (#116).
 */
export default function CategoriesPage() {
  const router = useRouter();
  const [bank, setBank] = useState<LoadedBank | null | undefined>(
    () => loadedBank() ?? undefined,
  );
  const progress = useSyncExternalStore(
    subscribeProgress,
    getProgressSnapshot,
    getProgressServerSnapshot,
  );
  const [selected, setSelected] = useState<string[]>([]);
  // The filter paints pre-paint (#31). Empty through hydration to match SSR.
  // Counts need no cache of their own: they come from the bank, which a
  // client-side visit already holds (`loadedBank`), so they paint at once too.
  useIsomorphicLayoutEffect(() => {
    setSelected(readFilter());
  }, []);

  useEffect(() => {
    hydrateProgress();
    let cancelled = false;
    void loadBank().then((loaded) => {
      if (!cancelled) setBank(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(
    () => (bank ? localCategoryRows(bank.questions, progress.recent) : null),
    [bank, progress.recent],
  );

  const byCategory = accuracyByCategory(rows?.accuracy);
  const countByCategory = new Map(
    (rows?.counts ?? []).map((c) => [c.category, c.count]),
  );

  const toggle = (key: string) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const play = () => {
    writeFilter(selected);
    // Client navigation (#31): `/` remounts PlayQuiz, which reads the
    // fresh filter in its state initializer. No full reload, no asset reparse.
    router.push("/");
  };

  return (
    <Shell showElo={false}>
      <main className="flex flex-1 flex-col pt-6">
        <p className="label text-muted">choose a category</p>
        <h1 className="mt-2 font-display text-title">
          {selected.length === 0 ? "Everything" : `${selected.length} selected`}
        </h1>
        <p className="mt-3 max-w-md text-body-sm text-muted">
          Filtered answers count like any other: they move your Elo on this device.
          Right side is your accuracy, the bracketed number is how many questions
          are in that category. A dash means you have not answered it yet.
        </p>

        {/* Instant paint (#31): the category list is static (CATEGORIES), so it
            renders on first paint. Only the bracket counts and accuracy bars
            fill in when their queries land — `…` while loading, cached numbers
            meanwhile. The numbers taking a beat is fine; the list blocking is
            what felt slow. */}
        <ul className="stagger mt-6 flex flex-col gap-2">
          {CATEGORIES.map((cat) => {
            const count = countByCategory.get(cat.key);
              const perf = byCategory.get(cat.key);
              const pct = perf?.pct ?? null;
              const active = selected.includes(cat.key);
              return (
                <li key={cat.key}>
                  <button
                    type="button"
                    onClick={() => toggle(cat.key)}
                    aria-pressed={active}
                    className={`flex min-h-12 w-full items-center gap-3 border px-3.5 py-3 text-left sm:gap-4 sm:px-4 transition-colors duration-150 ${
                      active
                        ? SIGNAL_FILL
                        : "border-ink-line text-paper hover:border-paper/50 hover:bg-paper/[0.04]"
                    }`}
                  >
                    <span className="flex w-40 shrink-0 items-baseline gap-2 sm:w-44">
                      <span className="text-option">{cat.label}</span>
                      <span className={`label ${active ? "text-ink/60" : "text-muted/60"}`}>
                        [{count ?? "…"}]
                      </span>
                    </span>
                    <span
                      className={`h-1 flex-1 ${
                        active ? "bg-ink/20" : "bg-ink-line"
                      }`}
                    >
                      <span
                        className={`block h-full ${
                          active ? "bg-ink" : pct !== null && pct >= 50 ? "bg-signal" : "bg-fail"
                        }`}
                        style={{ width: `${pct ?? 0}%` }}
                      />
                    </span>
                    <span
                      className={`label w-12 shrink-0 text-right sm:w-16 ${
                        active ? "text-ink" : pct !== null ? "text-paper" : "text-muted/40"
                      }`}
                    >
                      {pct !== null ? `${pct}%` : "—"}
                    </span>
                  </button>
                </li>
              );
            })}
        </ul>

        <div className="mt-6 flex flex-wrap items-center gap-6">
          <Button onClick={play} className="w-fit">
            {selected.length === 0 ? "play everything" : "play selected"}
          </Button>
          {selected.length > 0 ? (
            <Button variant="secondary" onClick={() => setSelected([])}>
              clear
            </Button>
          ) : null}
        </div>
      </main>
    </Shell>
  );
}
