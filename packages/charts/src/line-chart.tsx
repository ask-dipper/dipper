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

export type LineChartProps = TimeSeriesChartProps;

export function extractLineConfigs(children: ReactNode): LineConfig[] {
  return seriesProps(children, Line).map(({ dataKey, stroke, strokeWidth, yAxisId }) => ({
    dataKey,
    stroke: stroke ?? chartCssVars.linePrimary,
    strokeWidth: strokeWidth ?? 2.5,
    yAxisId,
  }));
}

function ChartInner(props: TimeSeriesChartInnerProps): ReactNode {
  const lines = useMemo(() => extractLineConfigs(props.children), [props.children]);
  return (
    <TimeSeriesChartInner {...props} clipPathId="chart-grow-clip" lines={lines}>
      {props.children}
    </TimeSeriesChartInner>
  );
}

export function LineChart(props: LineChartProps): ReactNode {
  return <TimeSeriesChartFrame {...props} Inner={ChartInner} />;
}
