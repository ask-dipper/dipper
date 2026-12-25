"use client";

import { memo, type ReactNode, useMemo } from "react";
import { clipRevealTransition } from "./animation.ts";
import { useSeriesFade } from "./series-fade.tsx";
import {
  defaultScatterColors,
  useTooltipData,
  useChartStable,
  useYScale,
} from "./chart-context.tsx";

export interface ScatterProps {
  readonly dataKey: string;
  /** Y-scale group id (Recharts `yAxisId`). Default: `"left"`. */
  readonly yAxisId?: string | number | undefined;
  /** Marker fill color. Defaults to series stroke or chart palette color. */
  readonly fill?: string | undefined;
  /** Whether to animate markers on reveal. Default: true */
  readonly animate?: boolean | undefined;
}

/** A marker's radius in pixels. The chart also leaves this much room at each end of its x axis. */
export const RADIUS = 4;

/** How much every marker but the hovered one shows. */
const INACTIVE_OPACITY = 0.35;

interface PointAt {
  readonly index: number;
  readonly cx: number;
  readonly cy: number;
  readonly revealDelay: number;
}

const StaticDot = memo(function StaticDotImpl({
  cx,
  cy,
  fill,
  scale = 1,
}: {
  readonly cx: number;
  readonly cy: number;
  readonly fill: string;
  readonly scale?: number;
}) {
  return <circle cx={cx} cy={cy} fill={fill} r={RADIUS * scale} />;
});

function DimLayer({ children }: { readonly children: ReactNode }): ReactNode {
  const dim = useTooltipData() !== null;
  return (
    <g
      opacity={dim ? INACTIVE_OPACITY : 1}
      style={{ transition: "opacity var(--theme-quick) var(--theme-ease)" }}
    >
      {children}
    </g>
  );
}

function ActiveHighlight({
  points,
  fill,
}: {
  readonly points: readonly PointAt[];
  readonly fill: string;
}): ReactNode {
  const tooltipData = useTooltipData();
  if (tooltipData === null) {
    return null;
  }
  const active = points.find((point) => point.index === tooltipData.index);
  if (active === undefined) {
    return null;
  }
  return <StaticDot cx={active.cx} cy={active.cy} fill={fill} scale={1.35} />;
}

function RevealingDots({
  dataKey,
  points,
  fill,
  revealEpoch,
}: {
  readonly dataKey: string;
  readonly points: readonly PointAt[];
  readonly fill: string;
  readonly revealEpoch: number;
}): ReactNode {
  return (
    <g>
      {points.map((point) => (
        <g
          className="animate-scatter-in"
          key={`${dataKey}-${String(point.index)}-${String(revealEpoch)}`}
          style={{ opacity: 0, animationDelay: `${String(point.revealDelay * 1000)}ms` }}
        >
          <StaticDot cx={point.cx} cy={point.cy} fill={fill} />
        </g>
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
  readonly isRevealing: boolean;
  readonly revealDurationSec: number;
}): PointAt[] {
  const { data, dataKey, xAt, yScale, innerWidth, isRevealing, revealDurationSec } = options;
  return data.flatMap((d, index) => {
    const value = d[dataKey];
    if (typeof value !== "number") {
      return [];
    }
    const cx = xAt(d);
    const cy = yScale(value);
    const leadingEdge = Math.max(0, cx - RADIUS);
    const revealDelay =
      innerWidth > 0 && isRevealing ? (leadingEdge / innerWidth) * revealDurationSec : 0;
    return [{ index, cx, cy, revealDelay }];
  });
}

function useScatterSeriesPoints(
  dataKey: string,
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
        isRevealing,
        revealDurationSec,
      }),
    [chart.data, chart.innerWidth, chart.x, dataKey, isRevealing, revealDurationSec, yScale],
  );
}

/** One series of points. The chart reads `dataKey`, `fill`, and `yAxisId` from it. */
export function Scatter(props: ScatterProps): ReactNode {
  const { dataKey, yAxisId } = props;
  const chart = useChartStable();
  const seriesIndex = Math.max(
    0,
    chart.lines.findIndex((line) => line.dataKey === dataKey),
  );
  const seriesConfig = chart.lines[seriesIndex];
  const yScale = useYScale(yAxisId ?? seriesConfig?.yAxisId);
  const fill = props.fill ?? seriesConfig?.stroke ?? defaultScatterColors[0];
  const isRevealing = props.animate !== false && !chart.isLoaded;
  const fade = useSeriesFade(dataKey);
  const points = useScatterSeriesPoints(dataKey, isRevealing, yScale);

  if (isRevealing) {
    return (
      <RevealingDots
        dataKey={dataKey}
        points={points}
        revealEpoch={chart.revealEpoch}
        fill={fill}
      />
    );
  }

  return (
    <g {...fade}>
      <DimLayer>
        {points.map((point) => (
          <StaticDot
            cx={point.cx}
            cy={point.cy}
            key={`${dataKey}-${String(point.index)}`}
            fill={fill}
          />
        ))}
      </DimLayer>
      <ActiveHighlight points={points} fill={fill} />
    </g>
  );
}

Scatter.displayName = "Scatter";
