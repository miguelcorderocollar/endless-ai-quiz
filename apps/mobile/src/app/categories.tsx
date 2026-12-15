import { router } from "expo-router";
import { useQuery, useConvexAuth } from "convex/react";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { api } from "@convex/_generated/api";
import { localBank } from "@/lib/localBank";
import { filterStore, progressStore } from "@/lib/progress";
import { usePersistedStore } from "@/lib/usePersistedStore";
import { accuracyByCategory, localCategoryRows } from "@shared/lib/quiz/categoryAccuracy";
import { CATEGORIES, type CategoryKey } from "@shared/lib/questions/categories";
import { CategoryRow } from "@/components/CategoryRow";
import { PrimaryButton } from "@/components/PrimaryButton";
import { ScreenFrame } from "@/components/ScreenFrame";
import {
  getNetworkServerSnapshot,
  getNetworkSnapshot,
  startNetworkListener,
  subscribeNetwork,
} from "@/lib/network";
import { colors, fonts, label } from "@/theme";

/**
 * The fun-mode filter (#12), and the web's `/categories` page: the same list, the
 * same bracket counts, and the same per-category accuracy bars. Tapping a
 * category narrows the draw, tapping again clears it, and "everything" empties
 * the set. Only the draw reads it: filtered answers are scored like any other
 * and move the Elo, which the copy says (#68).
 *
 * A dash is not a zero. A category you have never answered has no bar and no
 * percentage, and the arithmetic behind that distinction is shared with the web
 * (`accuracyByCategory`) so the two cannot disagree about it.
 */
export default function CategoriesScreen() {
  const filter = usePersistedStore(filterStore);
  const progress = usePersistedStore(progressStore);
  const { isAuthenticated } = useConvexAuth();
  const stats = useQuery(api.answers.myStats, isAuthenticated ? {} : "skip");

  const selected = useMemo(() => new Set(filter), [filter]);

  // Counts come from the bundled bank, as on the web: no query, so a guest
  // (and a plane) needs no backend here (#222). Accuracy for a guest is the
  // device ring; a signed-in player's lifetime rollup replaces it below.
  const local = useMemo(
    () => localCategoryRows(localBank(), progress.recent),
    [progress.recent],
  );

  const countByCategory = useMemo(
    () => new Map(local.counts.map((row) => [row.category, row.count])),
    [local],
  );

  // Signed in, the server rollup is the truth. While it loads show dashes, not
  // the device ring that would then jump; offline (it never lands) the ring is
  // the honest fallback.
  const online = useSyncExternalStore(
    subscribeNetwork,
    getNetworkSnapshot,
    getNetworkServerSnapshot,
  ).online;
  useEffect(() => {
    startNetworkListener();
  }, []);
  const accuracyRows = !isAuthenticated
    ? local.accuracy
    : stats !== undefined
      ? (stats?.byCategory ?? [])
      : online
        ? []
        : local.accuracy;
  const byCategory = accuracyByCategory(accuracyRows);

  const toggle = useCallback(
    (key: CategoryKey) => {
      const next = selected.has(key)
        ? filter.filter((k) => k !== key)
        : [...filter, key];
      filterStore.set(next);
    },
    [filter, selected],
  );

  const clear = useCallback(() => filterStore.set([]), []);

  const done = useCallback(() => {
    // The quiz keys its drawn stream on the filter, so returning to it has to
    // reset that screen rather than pop back onto a stale question.
    // `dismissTo` is synchronous and idempotent — a second tap while the
    // transition runs is a no-op, not a state to track — so there is no `busy`
    // flag here. (One used to exist and was never reset; a failed navigation
    // would have wedged the button disabled.)
    router.dismissTo("/");
  }, []);

  return (
    <ScreenFrame onClose={() => router.back()}>
      <Text style={[label, styles.kicker]}>choose a category</Text>
      <Text style={styles.copy}>
        Filtered answers count like any other: they move your Elo. The bar is
        your accuracy; the bracketed number is how many questions are in that
        category. A dash means you have not answered it yet.
      </Text>

      <View style={styles.list}>
        {CATEGORIES.map((category) => (
          <CategoryRow
            key={category.key}
            name={category.label}
            count={countByCategory.get(category.key)}
            pct={byCategory.get(category.key)?.pct ?? null}
            active={selected.has(category.key)}
            onToggle={() => toggle(category.key)}
          />
        ))}
      </View>

      <View style={styles.actions}>
        <PrimaryButton
          text={selected.size === 0 ? "play everything" : "play selected"}
          accessibilityLabel={selected.size === 0 ? "Play everything" : "Play selected"}
          onPress={done}
        />
        {selected.size > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear selection"
            onPress={clear}
            hitSlop={8}
          >
            <Text style={[label, styles.clear]}>clear</Text>
          </Pressable>
        ) : null}
      </View>
    </ScreenFrame>
  );
}

const styles = StyleSheet.create({
  kicker: { color: colors.muted },
  copy: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    marginTop: 16,
    maxWidth: 460,
  },
  list: { marginTop: 24, gap: 8 },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    marginTop: 32,
  },
  clear: { color: colors.muted },
});
