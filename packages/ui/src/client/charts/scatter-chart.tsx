"use client";

import { Children, isValidElement, type ReactNode, useMemo } from "react";
import { defaultScatterColors, type LineConfig } from "./chart-context.tsx";
import { ScatterChartInner } from "./scatter-chart-shell.tsx";
import {
  TimeSeriesChartFrame,
  type TimeSeriesChartInnerProps,
  type TimeSeriesChartProps,
} from "./time-series-chart-frame.tsx";

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function readAxisId(value: unknown): string | number | undefined {
  return typeof value === "string" || typeof value === "number" ? value : undefined;
}

function readScatterConfig(props: unknown, index: number): LineConfig | null {
  if (typeof props !== "object" || props === null) {
    return null;
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(props));
  const dataKey = nonEmptyString(record["dataKey"]);
  if (dataKey === undefined) {
    return null;
  }
  const seriesColor = defaultScatterColors[index % defaultScatterColors.length] ?? "var(--chart-1)";
  return {
    dataKey,
    stroke: nonEmptyString(record["fill"]) ?? nonEmptyString(record["stroke"]) ?? seriesColor,
    strokeWidth: typeof record["radius"] === "number" ? record["radius"] : 5,
    yAxisId: readAxisId(record["yAxisId"]),
  };
}

/** Each child with a `dataKey` is a series; its radius travels in `strokeWidth`. */
function extractScatterConfigs(children: ReactNode): LineConfig[] {
  const configs: LineConfig[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) {
      return;
    }
    const config = readScatterConfig(child.props, configs.length);
    if (config !== null) {
      configs.push(config);
    }
  });
  return configs;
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

export { Scatter } from "./scatter.tsx";
