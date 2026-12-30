"use client";

import { curveNatural } from "@visx/curve";
import { LinePath } from "@visx/shape";
import { type ComponentProps, type ReactNode, useCallback } from "react";
import { chartCssVars, useChartStable, useYScale } from "./chart-context.tsx";
import { standsAlone } from "./lone-points.ts";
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
  const { data, x } = useChartStable();
  const yScale = useYScale(yAxisId);
  const fade = useSeriesFade(dataKey);

  const getY = useCallback(
    (d: Record<string, unknown>) => {
      const value = d[dataKey];
      return typeof value === "number" ? yScale(value) : Number.NaN;
    },
    [dataKey, yScale],
  );

  const defined = (row: Record<string, unknown>): boolean => Number.isFinite(getY(row));

  return (
    <g {...fade}>
      <LinePath
        curve={curve}
        data={data}
        defined={defined}
        stroke={stroke}
        strokeDasharray={dashArray}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
        x={x.at}
        y={getY}
      />
      {data.map((row, index) =>
        standsAlone(data, index, defined) ? (
          <circle
            cx={x.at(row)}
            cy={getY(row)}
            fill={stroke}
            // Two rows can share a date or label, so a dot is known by its row.
            key={index}
            r={strokeWidth + 2}
            stroke={chartCssVars.background}
            strokeWidth={2}
          />
        ) : null,
      )}
    </g>
  );
}

Line.displayName = "Line";
