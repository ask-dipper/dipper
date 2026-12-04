// What sits around a series chart's marks: its grid, its two axes, and Bklit's chart. Values run
// up the left side, or along the bottom when a bar chart is horizontal (concept/apps.md#components):
// its categories then read down the left side, in the dataset's row order.
import type { ReactNode } from "react";
import { Grid } from "../charts/grid.tsx";
import { BarCategoryAxis, BarValueAxis } from "../charts/horizontal-bar-axes.tsx";
import { YAxis } from "../charts/y-axis.tsx";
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
      xAxis: drawing.xAxis(labelSlot),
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
