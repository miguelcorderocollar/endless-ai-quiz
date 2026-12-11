import { displayRating } from "@shared/lib/quiz/elo";
import { StyleSheet, Text } from "react-native";
import Svg, { G, Line, Polyline, Text as SvgText } from "react-native-svg";

import { CHART_MIN_SPAN, GRID_FRACTIONS } from "@shared/lib/quiz/histogram";
import { colors, fonts } from "@/theme";

/**
 * The Elo-over-time chart (`src/components/Stats.tsx` on the web), redrawn in
 * `react-native-svg` rather than a chart library.
 *
 * The geometry is deliberately the same arithmetic as the web's: same four
 * gridlines at 15/40/65/90% of the value span, same signal-coloured median line,
 * same `Math.max(hi - lo, 40)` floor so a flat rating does not get a wildly
 * magnified axis. Two views of the same data that disagree by a few pixels would
 * read as a bug in the app, which is the thing this whole pass exists to
 * prevent.
 *
 * It is drawn **1:1** — the viewBox is the panel in dp — and that is the third
 * attempt at the sizing, so it is worth saying why the other two were wrong.
 *
 * The web stretches: a 560x220 viewBox in a 672x240 box with
 * `preserveAspectRatio="none"`, which is 1.20x horizontally against 1.09x
 * vertically. Mild. Copying that stretch onto a 372x300dp panel is 0.66x against
 * 1.36x — a factor of two — so the gridline labels came out visibly squashed and
 * elongated. Equal heights, wrong-looking numbers: the worst of both.
 *
 * Keeping the aspect ratio instead fixed the distortion and left the chart at
 * 146dp in a 300dp panel, which is where the dead space came back from.
 *
 * So neither: the viewBox *is* the measured panel, everything inside is computed
 * as a fraction of it, and the default uniform scale makes it fill the box with
 * nothing scaled at all. Labels render at the 11 they ask for. The chart's shape
 * changes with the panel rather than being stretched into it, which is what
 * adapting to the space is supposed to mean.
 */

/**
 * The web's padding as fractions of its viewBox height (28 and 22 of 220), so
 * the margins scale with the panel instead of staying pinned to a 220 that no
 * longer exists. `PAD_X` stays absolute: it is a horizontal inset and the web's
 * 8px reads the same on a phone column.
 */
const PAD_X = 8;
const PAD_TOP_FRACTION = 28 / 220;
const PAD_BOTTOM_FRACTION = 22 / 220;

/** The web's label size, used directly because the drawing is 1:1. */
const LABEL_SIZE = 11;

export type EloPoint = { t: number; r: number };

export function EloChart({
  points,
  median,
  width,
  height,
}: {
  points: EloPoint[];
  median: number | null;
  /** Measured by the caller. */
  width: number;
  /** Measured by the caller, so both plots share one max height. */
  height: number;
}) {
  if (points.length < 2) {
    return (
      <Text style={styles.blank}>
        Answer more questions and your line draws itself here.
      </Text>
    );
  }

  const values = points.map((p) => p.r);
  const lo = Math.min(...values, median ?? Infinity);
  const hi = Math.max(...values, median ?? -Infinity);
  const span = Math.max(hi - lo, CHART_MIN_SPAN);
  const padTop = height * PAD_TOP_FRACTION;
  const plotH = height * (1 - PAD_TOP_FRACTION - PAD_BOTTOM_FRACTION);
  const x = (i: number) =>
    PAD_X + (i / (points.length - 1)) * (width - PAD_X * 2);
  const y = (r: number) => padTop + (1 - (r - lo) / span) * plotH;
  const line = points
    .map((p, i) => `${x(i).toFixed(1)},${y(p.r).toFixed(1)}`)
    .join(" ");

  return (
    // viewBox == the panel, so the default uniform scale is 1:1 and nothing is
    // distorted in either direction.
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      {GRID_FRACTIONS.map((f) => {
        const v = Math.round(lo + span * f);
        return (
          <G key={f}>
            <Line
              x1={PAD_X}
              x2={width - PAD_X}
              y1={y(v)}
              y2={y(v)}
              stroke={colors.inkLine}
              strokeWidth={1}
            />
            <SvgText
              x={PAD_X + 2}
              y={y(v) - 4}
              fill={colors.muted}
              fontSize={LABEL_SIZE}
              fontFamily={fonts.mono}
            >
              {String(v)}
            </SvgText>
          </G>
        );
      })}
      {median !== null ? (
        <G>
          <Line
            x1={PAD_X}
            x2={width - PAD_X}
            y1={y(median)}
            y2={y(median)}
            stroke={colors.signal}
            strokeWidth={2}
          />
          <SvgText
            x={PAD_X + 2}
            y={y(median) - 6}
            fill={colors.signal}
            fontSize={LABEL_SIZE}
            fontFamily={fonts.mono}
          >
            {`median ${displayRating(median)}`}
          </SvgText>
        </G>
      ) : null}
      <Polyline
        points={line}
        fill="none"
        stroke={colors.paper}
        strokeWidth={1.5}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  blank: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 22,
    color: colors.muted,
    maxWidth: 380,
  },
});
