import { displayRating } from "@shared/lib/quiz/elo";
import { useCallback, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";

import { Distribution } from "@/components/Distribution";
import { EloChart } from "@/components/EloChart";
import { PANEL_HEIGHT } from "@/components/plot";
import type { ProfileData } from "@/lib/useProfileData";
import { colors, fonts, label } from "@/theme";

import { Note } from "./Note";
import { ProfileBlock } from "./ProfileBlock";
import { ChartSkeleton, DistributionSkeleton } from "./ProfileSkeletons";

type Tab = "you" | "all";

/**
 * The Elo block: the rating and its subhead, then the you / all-players tabs
 * over the chart and the distribution.
 */
type StatsData = Pick<
  ProfileData,
  | "rating"
  | "stats"
  | "bestStreak"
  | "isAuthenticated"
  | "offline"
  | "history"
  | "population"
  | "guestSettled"
>;

export function StatsTabs({ data }: { data: StatsData }) {
  const { rating, stats, bestStreak, isAuthenticated, offline } = data;
  const [tab, setTab] = useState<Tab>("you");
  // The measured plot box. Both tabs read it, so the chart and the histogram
  // are drawn into the same rectangle rather than each assuming one.
  const [plot, setPlot] = useState({ width: 0, height: 0 });

  const onPlot = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setPlot((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);

  return (
    <ProfileBlock kicker="elo rating">
      <Text style={styles.elo}>{displayRating(rating)}</Text>
      <Text style={[label, styles.subhead]}>
        {stats
          ? `${stats.answered} answered · streak ${stats.streak} · best ${bestStreak}`
          : isAuthenticated && !offline
            ? "no answers yet on this account"
            : "on this device only · sign in to sync"}
      </Text>

      <View style={styles.tabs}>
        {(["you", "all"] as const).map((t) => (
          <Pressable
            key={t}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t }}
            onPress={() => setTab(t)}
            style={({ pressed }) => [
              styles.tab,
              tab === t && styles.tabActive,
              pressed && tab !== t && styles.tabPressed,
            ]}
          >
            <Text
              style={[label, tab === t ? styles.tabLabelActive : styles.tabLabel]}
            >
              {t === "you" ? "you" : "all players"}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.chart} onLayout={onPlot}>
        <Panel tab={tab} plot={plot} data={data} />
      </View>
    </ProfileBlock>
  );
}

function Panel({
  tab,
  plot,
  data,
}: {
  tab: Tab;
  plot: { width: number; height: number };
  data: StatsData;
}) {
  const { stats, isAuthenticated, offline, history, population, guestSettled } = data;
  // Skeletons need no measurement — fixed heights — so they paint on the first
  // frame instead of null. The old `width === 0` gate left the panel black
  // until layout landed, which is the flash this whole cache exists to kill.
  if (plot.width === 0) {
    return tab === "you" ? <ChartSkeleton /> : <DistributionSkeleton />;
  }
  if (tab === "you") {
    if (history === undefined && !offline && isAuthenticated) return <ChartSkeleton />;
    return (
      <EloChart
        points={history ?? []}
        median={population?.median ?? null}
        width={plot.width}
        height={plot.height}
      />
    );
  }
  if (guestSettled && !population) {
    // No population query for a guest (#222: guests make zero Convex calls).
    // A cached snapshot (#119) will fill this in.
    return <Note>Sign in to see how your Elo compares with other players.</Note>;
  }
  if (population === undefined && !offline) return <DistributionSkeleton />;
  return (
    <Distribution
      buckets={population?.buckets ?? []}
      count={population?.count ?? 0}
      median={population?.median ?? null}
      percentile={population?.percentile ?? null}
      rating={isAuthenticated ? (stats?.rating ?? null) : null}
      width={plot.width}
    />
  );
}

const styles = StyleSheet.create({
  elo: {
    fontFamily: fonts.display,
    fontSize: 64,
    lineHeight: 72,
    color: colors.paper,
    marginTop: 8,
  },
  subhead: { color: colors.muted, marginTop: 16 },
  tabs: { flexDirection: "row", gap: 12, marginTop: 32 },
  tab: {
    borderWidth: 1,
    borderColor: colors.inkLine,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  tabActive: { borderColor: colors.signal, backgroundColor: colors.signal },
  tabPressed: { borderColor: colors.signal },
  tabLabel: { color: colors.muted },
  tabLabelActive: { color: colors.ink },
  // The max height both plots adapt to: the chart draws into this exact box,
  // the histogram fills whatever its axis and caption leave of it.
  chart: { marginTop: 12, height: PANEL_HEIGHT },
});
