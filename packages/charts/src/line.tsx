"use client";

import { curveNatural } from "@visx/curve";
import { LinePath } from "@visx/shape";
import { type ComponentProps, type ReactNode, useCallback } from "react";
import { chartCssVars, useChartStable, useYScale } from "./chart-context.tsx";
import { useSeriesFade } from "./series-fade.tsx";

type CurveFactory = ComponentProps<typeof LinePath>["curve"];

export interface LineProps {
  /** Key in data to use for y values */
  readonly dataKey: string;
  /** Y-scale group id (Recharts `yAxisId`). Default: `"left"`. */
  readonly yAxisId?: string | number | undefined;
  /** Stroke color. Default: var(--chart-line-primary) */
  readonly stroke?: string | undefined;
  /** Stroke width. Default: 2.5 */
  readonly strokeWidth?: number | undefined;
  /** Curve function. Default: curveNatural */
  readonly curve?: CurveFactory | undefined;
  /** SVG dash pattern for the series. Omit it for a solid line. */
  readonly dashArray?: string | undefined;
}

export function Line({
  dataKey,
  yAxisId,
  stroke = chartCssVars.linePrimary,
  strokeWidth = 2.5,
  curve = curveNatural,
  dashArray,
}: LineProps): ReactNode {
  const { renderData, x } = useChartStable();
  const yScale = useYScale(yAxisId);
  const fade = useSeriesFade(dataKey);

  const getY = useCallback(
    (d: Record<string, unknown>) => {
      const value = d[dataKey];
      return typeof value === "number" ? yScale(value) : Number.NaN;
    },
    [dataKey, yScale],
  );

  return (
    <g {...fade}>
      <LinePath
        curve={curve}
        data={renderData}
        defined={(d) => Number.isFinite(getY(d))}
        stroke={stroke}
        strokeDasharray={dashArray}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
        x={x.at}
        y={getY}
      />
    </g>
  );
}

Line.displayName = "Line";
