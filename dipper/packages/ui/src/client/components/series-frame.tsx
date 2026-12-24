// What sits around a series chart's marks: its grid, its two axes, and Bklit's chart. Values run
// up the left side, or along the bottom when a bar chart is horizontal (concept/apps.md#components):
// its categories then read down the left side, in the dataset's row order.
import { type ChartData, minutesOf } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Grid, BarCategoryAxis, BarValueAxis, XAxis, YAxis } from "@dipper/charts";
import type { SeriesDrawing } from "./series-types.tsx";

export interface SeriesFrame {
  readonly grid: ReactNode;
  /** The axis that names each bucket: its date or its category. */
  readonly xAxis: ReactNode;
  /** The axis that writes the values, in the format the chart gives it. */
  readonly ValueAxis: typeof YAxis | typeof BarValueAxis;
  readonly chart: SeriesDrawing["chart"];
  /** Whether hovering draws a line through the bucket. Horizontal bars dim the others instead. */
  readonly crosshair: boolean;
}

/**
 * Horizontal bars: value labels in the bottom 28px, and room at the right for half of the last
 * one. The chart sizes the left margin to the category names.
 */
const HORIZONTAL_MARGIN = { top: 8, right: 24, bottom: 28, left: 0 };

/** The room a label with a time of day needs, such as "Nov 14, 12:30 PM", in pixels. */
const CLOCK_LABEL_SLOT = 128;

/** Buckets shorter than a day are labeled with their time, which is wider than a date. */
export function labelSlotOf({ granularity = "" }: ChartData): number | undefined {
  const clock = granularity === "second" || minutesOf(granularity) !== undefined;
  return clock ? CLOCK_LABEL_SLOT : undefined;
}

/** The frame the drawing takes: horizontal when asked for and the type can be, as only bars can. */
export function frameOf(
  drawing: SeriesDrawing,
  horizontal: boolean,
  labelSlot?: number,
): SeriesFrame {
  const sideways = horizontal ? drawing.horizontal : undefined;
  if (sideways === undefined) {
    return {
      grid: <Grid key="grid" horizontal numTicksRows={4} />,
      xAxis: <XAxis key="x" maxLabels={8} labelSlot={labelSlot} />,
      ValueAxis: YAxis,
      chart: drawing.chart,
      crosshair: true,
    };
  }
  return {
    grid: <Grid key="grid" horizontal={false} vertical numTicksColumns={4} />,
    xAxis: <BarCategoryAxis key="x" />,
    ValueAxis: BarValueAxis,
    // In a fragment, so the chart is an element, as each drawing's own is.
    chart: (plot, children) => <>{sideways({ ...plot, margin: HORIZONTAL_MARGIN }, children)}</>,
    crosshair: false,
  };
}
