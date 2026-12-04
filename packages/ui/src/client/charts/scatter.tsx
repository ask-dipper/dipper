"use client";

import { motion } from "motion/react";
import { memo, type ReactNode, useMemo } from "react";
import { clipRevealTransition } from "./animation.ts";
import { useSeriesFade } from "./series-fade.tsx";
import {
  defaultScatterColors,
  useChartHover,
  useChartStable,
  useYScale,
} from "./chart-context.tsx";

export interface ScatterProps {
  readonly dataKey: string;
  /** Y-scale group id (Recharts `yAxisId`). Default: `"left"`. */
  readonly yAxisId?: string | number | undefined;
  /** Marker fill color. Defaults to series stroke or chart palette color. */
  readonly fill?: string | undefined;
  /** Marker stroke color. */
  readonly stroke?: string | undefined;
  /** Marker stroke width. Default: 0 */
  readonly strokeWidth?: number | undefined;
  /** Circle radius in px. Default: 5 */
  readonly radius?: number | undefined;
  /** Opacity for inactive markers when hovering. Default: 0.5 */
  readonly inactiveOpacity?: number | undefined;
  /** Blur in px for inactive markers when hovering. Default: 0 */
  readonly inactiveBlur?: number | undefined;
  /** Whether to animate markers on reveal. Default: true */
  readonly animate?: boolean | undefined;
}

interface PointAt {
  readonly index: number;
  readonly cx: number;
  readonly cy: number;
  readonly revealDelay: number;
}

interface DotStyle {
  readonly radius: number;
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
}

const StaticDot = memo(function StaticDotImpl({
  cx,
  cy,
  style,
  scale = 1,
}: {
  readonly cx: number;
  readonly cy: number;
  readonly style: DotStyle;
  readonly scale?: number;
}) {
  return (
    <circle
      cx={cx}
      cy={cy}
      fill={style.fill}
      r={style.radius * scale}
      stroke={style.strokeWidth > 0 ? style.stroke : undefined}
      strokeWidth={style.strokeWidth > 0 ? style.strokeWidth : undefined}
    />
  );
});

function DimLayer({
  inactiveOpacity,
  inactiveBlur,
  children,
}: {
  readonly inactiveOpacity: number;
  readonly inactiveBlur: number;
  readonly children: ReactNode;
}): ReactNode {
  const { tooltipData } = useChartHover();
  const dim = tooltipData !== null;
  return (
    <g
      opacity={dim ? inactiveOpacity : 1}
      style={{
        transition: "opacity 0.15s ease-in-out, filter 0.15s ease-in-out",
        filter: dim && inactiveBlur > 0 ? `blur(${String(inactiveBlur)}px)` : "none",
      }}
    >
      {children}
    </g>
  );
}

function ActiveHighlight({
  points,
  style,
}: {
  readonly points: readonly PointAt[];
  readonly style: DotStyle;
}): ReactNode {
  const { tooltipData } = useChartHover();
  if (tooltipData === null) {
    return null;
  }
  const active = points.find((point) => point.index === tooltipData.index);
  if (active === undefined) {
    return null;
  }
  return <StaticDot cx={active.cx} cy={active.cy} scale={1.35} style={style} />;
}

function RevealingDots({
  dataKey,
  points,
  style,
  revealEpoch,
}: {
  readonly dataKey: string;
  readonly points: readonly PointAt[];
  readonly style: DotStyle;
  readonly revealEpoch: number;
}): ReactNode {
  return (
    <g>
      {points.map((point) => (
        <motion.g
          animate={{ opacity: 1 }}
          initial={{ opacity: 0 }}
          key={`${dataKey}-${String(point.index)}-${String(revealEpoch)}`}
          transition={{ duration: 0.35, delay: point.revealDelay, ease: "easeOut" }}
        >
          <StaticDot cx={point.cx} cy={point.cy} style={style} />
        </motion.g>
      ))}
    </g>
  );
}

function buildScatterPoints(options: {
  readonly data: readonly Record<string, unknown>[];
  readonly dataKey: string;
  readonly xAt: (d: Record<string, unknown>) => number;
  readonly yScale: (v: number) => number;
  readonly innerWidth: number;
  readonly radius: number;
  readonly isRevealing: boolean;
  readonly revealDurationSec: number;
}): PointAt[] {
  const { data, dataKey, xAt, yScale, innerWidth, radius, isRevealing, revealDurationSec } =
    options;
  return data.flatMap((d, index) => {
    const value = d[dataKey];
    if (typeof value !== "number") {
      return [];
    }
    const cx = xAt(d);
    const cy = yScale(value);
    const leadingEdge = Math.max(0, cx - radius);
    const revealDelay =
      innerWidth > 0 && isRevealing ? (leadingEdge / innerWidth) * revealDurationSec : 0;
    return [{ index, cx, cy, revealDelay }];
  });
}

function resolveScatterDotStyle(
  props: ScatterProps,
  seriesIndex: number,
  seriesStroke: string | undefined,
): DotStyle {
  const fallback =
    defaultScatterColors[seriesIndex % defaultScatterColors.length] ?? defaultScatterColors[0];
  const resolvedFill = props.fill ?? seriesStroke ?? fallback;
  return {
    radius: props.radius ?? 5,
    fill: resolvedFill,
    stroke: props.stroke ?? resolvedFill,
    strokeWidth: props.strokeWidth ?? 0,
  };
}

function useScatterSeriesPoints(
  dataKey: string,
  radius: number,
  isRevealing: boolean,
  yScale: ReturnType<typeof useYScale>,
): PointAt[] {
  const chart = useChartStable();
  const revealDurationSec =
    clipRevealTransition(chart.enterTransition).duration ?? chart.animationDuration / 1000;
  return useMemo(
    () =>
      buildScatterPoints({
        data: chart.data,
        dataKey,
        xAt: chart.x.at,
        yScale,
        innerWidth: chart.innerWidth,
        radius,
        isRevealing,
        revealDurationSec,
      }),
    [
      chart.data,
      chart.innerWidth,
      chart.x,
      dataKey,
      isRevealing,
      radius,
      revealDurationSec,
      yScale,
    ],
  );
}

/** One series of points. The chart reads `dataKey`, `fill`, `radius`, and `yAxisId` from it. */
export function Scatter(props: ScatterProps): ReactNode {
  const { dataKey, yAxisId } = props;
  const chart = useChartStable();
  const seriesIndex = Math.max(
    0,
    chart.lines.findIndex((line) => line.dataKey === dataKey),
  );
  const seriesConfig = chart.lines[seriesIndex];
  const yScale = useYScale(yAxisId ?? seriesConfig?.yAxisId);
  const dotStyle = resolveScatterDotStyle(props, seriesIndex, seriesConfig?.stroke);
  const isRevealing = props.animate !== false && !chart.isLoaded;
  const fade = useSeriesFade(dataKey);
  const points = useScatterSeriesPoints(dataKey, dotStyle.radius, isRevealing, yScale);

  if (isRevealing) {
    return (
      <RevealingDots
        dataKey={dataKey}
        points={points}
        revealEpoch={chart.revealEpoch ?? 0}
        style={dotStyle}
      />
    );
  }

  return (
    <g {...fade}>
      <DimLayer
        inactiveBlur={props.inactiveBlur ?? 0}
        inactiveOpacity={props.inactiveOpacity ?? 0.5}
      >
        {points.map((point) => (
          <StaticDot
            cx={point.cx}
            cy={point.cy}
            key={`${dataKey}-${String(point.index)}`}
            style={dotStyle}
          />
        ))}
      </DimLayer>
      <ActiveHighlight points={points} style={dotStyle} />
    </g>
  );
}

Scatter.displayName = "Scatter";
