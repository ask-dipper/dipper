"use client";

import { type ReactNode, useMemo } from "react";
import { seriesProps } from "./chart-children.ts";
import { Scatter } from "./scatter.tsx";
import { defaultScatterColors, type LineConfig } from "./chart-context.tsx";
import { ScatterChartInner } from "./scatter-chart-shell.tsx";
import {
  TimeSeriesChartFrame,
  type TimeSeriesChartInnerProps,
  type TimeSeriesChartProps,
} from "./time-series-chart-frame.tsx";

/** The shared scale calculation uses the point radius as its stroke width. */
function extractScatterConfigs(children: ReactNode): LineConfig[] {
  return seriesProps(children, Scatter).map(
    ({ dataKey, fill, stroke, radius, yAxisId }, index) => ({
      dataKey,
      stroke:
        [fill, stroke].find((color) => color !== undefined && color !== "") ??
        defaultScatterColors[index % defaultScatterColors.length] ??
        defaultScatterColors[0],
      strokeWidth: radius ?? 5,
      yAxisId,
    }),
  );
}

function ChartInner(props: TimeSeriesChartInnerProps): ReactNode {
  const lines = useMemo(() => extractScatterConfigs(props.children), [props.children]);
  return <ScatterChartInner {...props} lines={lines} />;
}

/**
 * Points at two numbers each: x from `xDataKey`, y from each child's `dataKey`. Neither axis is
 * forced to start at zero, and hovering picks the nearest point.
 */
export function ScatterChart(props: TimeSeriesChartProps): ReactNode {
  return <TimeSeriesChartFrame {...props} Inner={ChartInner} />;
}

export { Scatter };
