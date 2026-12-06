"use client";

// Local extension: Dipper's own area mark, built on the line chart's pieces. It draws the fill
// only; a `<Line>` with the same `dataKey` draws the edge, registers the series, and drives the
// y-domain and tooltip.
import { curveNatural } from "@visx/curve";
import { Area as AreaPath } from "@visx/shape";
import type { CurveFactory } from "d3-shape";
import { type ReactNode, useCallback } from "react";
import { chartCssVars, useChartStable, useYScale } from "./chart-context.tsx";
import { useSeriesFade } from "./series-fade.tsx";

export interface AreaProps {
  /** Key in data for the area's far edge: the series' values. */
  dataKey: string;
  /** Key in data for the edge the area starts from, such as a stack's running total. Default: zero. */
  baseKey?: string | undefined;
  /** Y-scale group id (Recharts `yAxisId`). Default: `"left"`. */
  yAxisId?: string | number | undefined;
  /** Fill color. Default: var(--chart-line-primary) */
  fill?: string | undefined;
  /** Curve function, the same as the series' line. Default: curveNatural */
  curve?: CurveFactory | undefined;
}

export function Area({
  dataKey,
  baseKey,
  yAxisId,
  fill = chartCssVars.linePrimary,
  curve = curveNatural,
}: AreaProps): ReactNode {
  const { renderData, x } = useChartStable();
  const yScale = useYScale(yAxisId);
  const fade = useSeriesFade(dataKey);

  const getY = useCallback(
    (datum: Record<string, unknown>, key: string) => {
      const value = datum[key];
      return typeof value === "number" ? yScale(value) : Number.NaN;
    },
    [yScale],
  );
  const getBase = useCallback(
    (datum: Record<string, unknown>) => {
      const base = baseKey === undefined ? Number.NaN : getY(datum, baseKey);
      return Number.isFinite(base) ? base : yScale(0);
    },
    [baseKey, getY, yScale],
  );

  return (
    <AreaPath
      curve={curve}
      data={renderData}
      defined={(datum) => Number.isFinite(getY(datum, dataKey))}
      fill={fill}
      pointerEvents="none"
      {...fade}
      stroke="none"
      x={x.at}
      y0={getBase}
      y1={(datum) => getY(datum, dataKey)}
    />
  );
}

Area.displayName = "Area";
