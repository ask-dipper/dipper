"use client";

import { Children, isValidElement, type ReactElement, type ReactNode, useMemo } from "react";
import type { LineConfig } from "./chart-context.tsx";
import { Line } from "./line.tsx";
import {
  TimeSeriesChartFrame,
  type TimeSeriesChartInnerProps,
  type TimeSeriesChartProps,
} from "./time-series-chart-frame.tsx";
import { TimeSeriesChartInner } from "./time-series-chart-shell.tsx";

export type LineChartProps = TimeSeriesChartProps;

/** Series renderers that carry a dataKey but must not drive the shared y-domain. */
const LINE_DOMAIN_EXCLUDED_NAMES = new Set([
  "ProfitLossLine",
  "LineSeriesTerminalMarker",
  "Area",
  "SeriesBar",
  "Scatter",
  "Candlestick",
  "Bar",
  "PatternArea",
]);

function getChildComponentName(child: ReactElement): string {
  if (typeof child.type !== "function") {
    return "";
  }
  if (
    "displayName" in child.type &&
    typeof child.type.displayName === "string" &&
    child.type.displayName !== ""
  ) {
    return child.type.displayName;
  }
  return child.type.name;
}

function readAxisId(value: unknown): string | number | undefined {
  return typeof value === "string" || typeof value === "number" ? value : undefined;
}

function readNestedChildren(value: unknown): ReactNode | undefined {
  return isValidElement(value) || Array.isArray(value) ? value : undefined;
}

function readLineProps(props: unknown): {
  readonly dataKey?: string | undefined;
  readonly stroke?: string | undefined;
  readonly strokeWidth?: number | undefined;
  readonly yAxisId?: string | number | undefined;
  readonly children?: ReactNode | undefined;
} {
  if (typeof props !== "object" || props === null) {
    return {};
  }
  const record: Record<string, unknown> = Object.fromEntries(Object.entries(props));
  return {
    dataKey: typeof record["dataKey"] === "string" ? record["dataKey"] : undefined,
    stroke: typeof record["stroke"] === "string" ? record["stroke"] : undefined,
    strokeWidth: typeof record["strokeWidth"] === "number" ? record["strokeWidth"] : undefined,
    yAxisId: readAxisId(record["yAxisId"]),
    children: readNestedChildren(record["children"]),
  };
}

function registersLineDomain(child: ReactElement, dataKey: string | undefined): boolean {
  if (dataKey === undefined || dataKey === "") {
    return false;
  }
  const componentName = getChildComponentName(child);
  if (componentName === "Line" || child.type === Line) {
    return true;
  }
  return !LINE_DOMAIN_EXCLUDED_NAMES.has(componentName);
}

export function extractLineConfigs(children: ReactNode): LineConfig[] {
  const configs: LineConfig[] = [];
  const visit = (node: ReactNode): void => {
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) {
        return;
      }
      const props = readLineProps(child.props);
      if (registersLineDomain(child, props.dataKey) && props.dataKey !== undefined) {
        configs.push({
          dataKey: props.dataKey,
          stroke: props.stroke ?? "var(--chart-line-primary)",
          strokeWidth: props.strokeWidth ?? 2.5,
          yAxisId: props.yAxisId,
        });
        return;
      }
      if (props.children !== undefined) {
        visit(props.children);
      }
    });
  };
  visit(children);
  return configs;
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
