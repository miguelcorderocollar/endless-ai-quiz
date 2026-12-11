import { router } from "expo-router";
import { useQuery, useConvexAuth } from "convex/react";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { myStats as myStatsRef } from "@/lib/api";
import { localBank } from "@/lib/localBank";
import { filterStore, progressStore } from "@/lib/progress";
import { usePersistedStore } from "@/lib/usePersistedStore";
import { accuracyByCategory, localCategoryRows } from "@shared/lib/quiz/categoryAccuracy";
import { CATEGORIES, type CategoryKey } from "@shared/lib/questions/categories";
import { SyncStatus } from "@/components/SyncStatus";
import {
  getNetworkServerSnapshot,
  getNetworkSnapshot,
  startNetworkListener,
  subscribeNetwork,
} from "@/lib/network";
import { BOTTOM_INSET, colors, fonts, GUTTER, label } from "@/theme";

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
  const stats = useQuery(myStatsRef, isAuthenticated ? {} : "skip");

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
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <View style={styles.frame}>
        {/* No title on this bar. The selected count used to sit here, but the
            play button below already says what will happen ("play everything"
            vs "play selected"), so it was a label restating the obvious. The
            bar keeps the sync status and the way back. */}
        <View style={styles.bar}>
          <View style={styles.barRight}>
            <SyncStatus />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to the quiz"
              onPress={() => router.back()}
              hitSlop={12}
            >
              <Text style={styles.close}>close</Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
        >
          <Text style={[label, styles.kicker]}>choose a category</Text>
          <Text style={styles.copy}>
            Filtered answers count like any other: they move your Elo. The bar
            is your accuracy; the bracketed number is how many questions are in
            that category. A dash means you have not answered it yet.
          </Text>

          <View style={styles.list}>
            {CATEGORIES.map((category) => {
              const active = selected.has(category.key);
              const count = countByCategory.get(category.key);
              const pct = byCategory.get(category.key)?.pct ?? null;
              const empty = count === 0;
              return (
                <Pressable
                  key={category.key}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: active, disabled: empty }}
                  accessibilityLabel={`${category.label}, ${count ?? "…"} questions${
                    pct === null ? "" : `, ${pct}% correct`
                  }`}
                  disabled={empty}
                  onPress={() => toggle(category.key)}
                  style={({ pressed }) => [
                    styles.row,
                    active && styles.rowActive,
                    empty && styles.rowEmpty,
                    pressed && !active && !empty && styles.rowPressed,
                  ]}
                >
                  <View style={styles.rowHead}>
                    <Text style={[styles.rowLabel, active && styles.onFill]}>
                      {category.label}
                    </Text>
                    <Text
                      style={[
                        label,
                        active ? styles.countActive : styles.count,
                      ]}
                    >
                      [{count ?? "…"}]
                    </Text>
                  </View>
                  <View style={[styles.track, active && styles.trackActive]}>
                    <View
                      style={[
                        styles.fill,
                        active
                          ? styles.fillActive
                          : pct !== null && pct >= 50
                            ? styles.fillGood
                            : styles.fillBad,
                        { width: `${pct ?? 0}%` },
                      ]}
                    />
                  </View>
                  <Text
                    style={[
                      label,
                      styles.pct,
                      active
                        ? styles.onFill
                        : pct !== null
                          ? styles.pctKnown
                          : styles.pctUnknown,
                    ]}
                  >
                    {pct !== null ? `${pct}%` : "—"}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                selected.size === 0 ? "Play everything" : "Play selected"
              }
              onPress={done}
              style={({ pressed }) => [
                styles.primary,
                pressed && styles.primaryPressed,
              ]}
            >
              <Text style={styles.primaryLabel}>
                {selected.size === 0 ? "play everything" : "play selected"}
              </Text>
            </Pressable>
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
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ink },
  frame: { flex: 1, paddingHorizontal: GUTTER, paddingBottom: BOTTOM_INSET },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.inkLine,
  },
  barRight: { flexDirection: "row", alignItems: "center", gap: 16 },
  close: { ...label, color: colors.muted },
  body: { paddingTop: 24, paddingBottom: 32 },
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
  row: {
    borderWidth: 1,
    borderColor: colors.inkLine,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowActive: { borderColor: colors.signal, backgroundColor: colors.signal },
  rowPressed: {
    borderColor: "rgba(242,239,233,0.5)",
    backgroundColor: "rgba(242,239,233,0.04)",
  },
  rowEmpty: { opacity: 0.4 },
  rowHead: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
  },
  rowLabel: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 20,
    color: colors.paper,
    flexShrink: 1,
  },
  count: { color: "rgba(111,117,128,0.6)", marginLeft: 8 },
  countActive: { color: "rgba(10,11,13,0.6)" },
  // `h-1` on the web, between the label row and the percentage.
  track: { height: 1, backgroundColor: colors.inkLine, marginTop: 10 },
  trackActive: { backgroundColor: "rgba(10,11,13,0.2)" },
  fill: { height: 1 },
  fillActive: { backgroundColor: colors.ink },
  fillGood: { backgroundColor: colors.signal },
  fillBad: { backgroundColor: colors.fail },
  pct: { textAlign: "right", marginTop: 8 },
  pctKnown: { color: colors.paper },
  pctUnknown: { color: "rgba(111,117,128,0.4)" },
  onFill: { color: colors.ink },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    marginTop: 32,
  },
  primary: {
    alignSelf: "flex-start",
    backgroundColor: colors.signal,
    borderWidth: 1,
    borderColor: colors.signal,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  primaryPressed: { backgroundColor: colors.paper, borderColor: colors.paper },
  primaryLabel: { ...label, color: colors.ink },
  clear: { color: colors.muted },
});
