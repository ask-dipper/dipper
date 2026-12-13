"use client";

import { type ReactNode, useMemo } from "react";
import { seriesProps } from "./chart-children.ts";
import { chartCssVars, type LineConfig } from "./chart-context.tsx";
import { Line } from "./line.tsx";
import {
  TimeSeriesChartFrame,
  type TimeSeriesChartInnerProps,
  type TimeSeriesChartProps,
} from "./time-series-chart-frame.tsx";
import { TimeSeriesChartInner } from "./time-series-chart-shell.tsx";

function useLines(children: ReactNode): LineConfig[] {
  return useMemo(
    () =>
      seriesProps(children, Line).map(({ dataKey, stroke, strokeWidth, yAxisId }) => ({
        dataKey,
        stroke: stroke ?? chartCssVars.linePrimary,
        strokeWidth: strokeWidth ?? 2.5,
        yAxisId,
      })),
    [children],
  );
}

function LineInner(props: TimeSeriesChartInnerProps): ReactNode {
  return <TimeSeriesChartInner {...props} lines={useLines(props.children)} includeZero={false} />;
}

function AreaInner(props: TimeSeriesChartInnerProps): ReactNode {
  return <TimeSeriesChartInner {...props} lines={useLines(props.children)} includeZero />;
}

export function LineChart(props: TimeSeriesChartProps): ReactNode {
  return <TimeSeriesChartFrame {...props} Inner={LineInner} />;
}

/** An area fills from zero to its line, even when all values are negative. */
export function AreaChart(props: TimeSeriesChartProps): ReactNode {
  return <TimeSeriesChartFrame {...props} Inner={AreaInner} />;
}
