// What the charts with two value axes share, a combo chart and a line chart with a right axis:
// the axes' names as Bklit takes them, the room the right one needs, and an axis as it is written.
import type { ReactNode } from "react";
import { YAxis } from "../charts/y-axis.tsx";
import type { Axis } from "../data/combo-axes.ts";
import { formatTick } from "../data/format.ts";
import type { ChartSeries } from "../data/series.ts";

export const LEFT = "left";
export const RIGHT = "right";

/** Room for the right axis' labels, as wide as the left's. */
export const RIGHT_ROOM = 56;

/** An axis written as its first measure is. */
export function sideAxis(
  first: ChartSeries | undefined,
  side: typeof LEFT | typeof RIGHT,
  { ticks }: Axis,
): ReactNode {
  return (
    <YAxis
      key={`y-${side}`}
      yAxisId={side}
      orientation={side}
      tickValues={ticks}
      formatValue={(value) => formatTick(value, first?.column.format, first?.format)}
    />
  );
}

/** Both axes' ends as Bklit takes them, by the axis' name. */
export const domainsOf = (axes: { left: Axis; right: Axis }): Record<string, [number, number]> => ({
  [LEFT]: axes.left.domain,
  [RIGHT]: axes.right.domain,
});
