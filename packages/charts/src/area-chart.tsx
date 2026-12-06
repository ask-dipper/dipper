"use client";

// Local extension: a line chart whose y-axis always includes zero, the edge an area fills from.
// It takes a line chart's children: an `<Area>` for each fill beside the `<Line>` of its edge.
import { type ReactNode, useMemo } from "react";
import type { LineConfig } from "./chart-context.tsx";
import { extractLineConfigs } from "./line-chart.tsx";
import {
  TimeSeriesChartFrame,
  type TimeSeriesChartInnerProps,
  type TimeSeriesChartProps,
} from "./time-series-chart-frame.tsx";
import { TimeSeriesChartInner } from "./time-series-chart-shell.tsx";

export type AreaChartProps = TimeSeriesChartProps;

/** A value of zero in every row, which a series that only drives the y-domain keeps on scale. */
const BASELINE_KEY = "__areaBaseline";

const BASELINE: LineConfig = { dataKey: BASELINE_KEY, stroke: "transparent", strokeWidth: 0 };

function ChartInner({
  children,
  domainLines: asked,
  ...props
}: TimeSeriesChartInnerProps): ReactNode {
  const lines = useMemo(() => extractLineConfigs(children), [children]);
  const domainLines = useMemo(() => [...(asked ?? lines), BASELINE], [asked, lines]);

  return (
    <TimeSeriesChartInner
      {...props}
      clipPathId="chart-grow-clip"
      domainLines={domainLines}
      lines={lines}
    >
      {children}
    </TimeSeriesChartInner>
  );
}

export function AreaChart({ data, ...props }: AreaChartProps): ReactNode {
  const rows = useMemo(() => data.map((row) => ({ ...row, [BASELINE_KEY]: 0 })), [data]);
  return <TimeSeriesChartFrame {...props} data={rows} Inner={ChartInner} />;
}
