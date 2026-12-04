"use client";

import { curveNatural } from "@visx/curve";
import { LinePath } from "@visx/shape";
import { type ComponentProps, type ReactNode, useCallback, useMemo, useRef } from "react";
import { chartCssVars, useChartStable, useYScale } from "./chart-context.tsx";
import { resolveDashTailBounds, usePathStrokeMetrics } from "./path-stroke-utils.ts";
import { SeriesDashTailOverlay } from "./series-dash-tail-overlay.tsx";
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
  /**
   * Data index from which the line stroke becomes dashed (inclusive).
   * Useful for projecting incomplete periods, e.g. dashed from yesterday through today.
   */
  readonly dashFromIndex?: number | undefined;
  /** Dash pattern for the tail segment when `dashFromIndex` is set. Default: "6,4" */
  readonly dashArray?: string | undefined;
}

export function Line({
  dataKey,
  yAxisId,
  stroke = chartCssVars.linePrimary,
  strokeWidth = 2.5,
  curve = curveNatural,
  dashFromIndex,
  dashArray = "6,4",
}: LineProps): ReactNode {
  const { data, renderData, x, innerHeight, innerWidth } = useChartStable();
  const yScale = useYScale(yAxisId);
  const pathRef = useRef<SVGPathElement>(null);
  const fade = useSeriesFade(dataKey);

  const metricsKey = useMemo(
    () => ({ renderData, innerWidth, yScale, dashFromIndex }),
    [renderData, innerWidth, yScale, dashFromIndex],
  );
  const { pathLength, pathD } = usePathStrokeMetrics(pathRef, metricsKey);

  const getY = useCallback(
    (d: Record<string, unknown>) => {
      const value = d[dataKey];
      return typeof value === "number" ? yScale(value) : Number.NaN;
    },
    [dataKey, yScale],
  );

  const hasDashTail = resolveDashTailBounds(dashFromIndex, data.length);
  const visibleStroke = hasDashTail ? "transparent" : stroke;

  return (
    <g {...fade}>
      <LinePath
        curve={curve}
        data={renderData}
        defined={(d) => Number.isFinite(getY(d))}
        innerRef={pathRef}
        stroke={visibleStroke}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
        x={x.at}
        y={getY}
      />

      <SeriesDashTailOverlay
        dashArray={dashArray}
        dashFromIndex={dashFromIndex}
        data={data}
        innerHeight={innerHeight}
        innerWidth={innerWidth}
        pathD={pathD}
        pathLength={pathLength}
        stroke={stroke}
        strokeWidth={strokeWidth}
        xAt={x.at}
      />
    </g>
  );
}

Line.displayName = "Line";
