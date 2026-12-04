"use client";

import type { ScaleLinear, ScaleTime } from "d3-scale";
import { useCallback, useRef } from "react";
import type { LineConfig, Margin, TooltipData } from "./chart-context";
import { localPointFromSvg } from "./scatter-svg";
import { useChartGesture, type ChartInteractionResult } from "./use-chart-gesture.ts";
import { normalizeYAxisId } from "./y-axis-scales";

type XScale = ScaleTime<number, number>;
type YScale = ScaleLinear<number, number>;

interface UseScatterChartInteractionParams {
  xScale: XScale;
  yScale: YScale;
  yScales: Record<string, YScale>;
  data: Record<string, unknown>[];
  lines: LineConfig[];
  margin: Margin;
  xAccessor: (d: Record<string, unknown>) => Date;
  bisectDate: (
    data: Record<string, unknown>[],
    date: Date,
    lo: number
  ) => number;
  canInteract: boolean;
  /** Local change: hover the nearest point in two dimensions instead of the nearest x. */
  nearestPoint?: boolean;
}

export function useScatterChartInteraction({
  xScale,
  yScale,
  yScales,
  data,
  lines,
  margin,
  xAccessor,
  bisectDate,
  canInteract,
  nearestPoint = false,
}: UseScatterChartInteractionParams): ChartInteractionResult {
  const pointerYRef = useRef<number>(0);

  const resolveTooltipFromX = useCallback(
    (pixelX: number): TooltipData | null => {
      if (nearestPoint) {
        let best: { d: Record<string, unknown>; index: number; distance: number } | null = null;
        data.forEach((d, index) => {
          const px = xScale(xAccessor(d)) ?? 0;
          for (const line of lines) {
            const value = d[line.dataKey];
            if (typeof value !== "number") continue;
            const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? yScale;
            const distance = (px - pixelX) ** 2 + ((axisScale(value) ?? 0) - pointerYRef.current) ** 2;
            if (!best || distance < best.distance) best = { d, index, distance };
          }
        });
        if (!best) return null;
        const { d, index } = best as { d: Record<string, unknown>; index: number };
        const yPositions: Record<string, number> = {};
        for (const line of lines) {
          const value = d[line.dataKey];
          if (typeof value === "number") {
            yPositions[line.dataKey] = (yScales[normalizeYAxisId(line.yAxisId)] ?? yScale)(value) ?? 0;
          }
        }
        return { point: d, index, x: xScale(xAccessor(d)) ?? 0, yPositions };
      }
      const x0 = xScale.invert(pixelX);
      const index = bisectDate(data, x0, 1);
      const d0 = data[index - 1];
      const d1 = data[index];

      if (!d0) {
        return null;
      }

      let d = d0;
      let finalIndex = index - 1;
      if (d1) {
        const d0Time = xAccessor(d0).getTime();
        const d1Time = xAccessor(d1).getTime();
        if (x0.getTime() - d0Time > d1Time - x0.getTime()) {
          d = d1;
          finalIndex = index;
        }
      }

      const yPositions: Record<string, number> = {};
      for (const line of lines) {
        const value = d[line.dataKey];
        if (typeof value === "number") {
          const axisScale = yScales[normalizeYAxisId(line.yAxisId)] ?? yScale;
          yPositions[line.dataKey] = axisScale(value) ?? 0;
        }
      }

      return {
        point: d,
        index: finalIndex,
        x: xScale(xAccessor(d)) ?? 0,
        yPositions,
      };
    },
    [xScale, yScale, yScales, data, lines, xAccessor, bisectDate, nearestPoint]
  );

  const resolveIndexFromX = useCallback(
    (pixelX: number): number => {
      const x0 = xScale.invert(pixelX);
      const index = bisectDate(data, x0, 1);
      const d0 = data[index - 1];
      const d1 = data[index];
      if (!d0) {
        return 0;
      }
      if (d1) {
        const d0Time = xAccessor(d0).getTime();
        const d1Time = xAccessor(d1).getTime();
        if (x0.getTime() - d0Time > d1Time - x0.getTime()) {
          return index;
        }
      }
      return index - 1;
    },
    [xScale, data, xAccessor, bisectDate]
  );

  const getChartX = useCallback(
    (
      event: React.MouseEvent<SVGGElement> | React.TouchEvent<SVGGElement>,
      touchIndex = 0
    ): number | null => {
      const svg = event.currentTarget.ownerSVGElement;
      let clientX: number;
      let clientY: number;

      if ("touches" in event) {
        const touch = event.touches[touchIndex];
        if (!touch) {
          return null;
        }
        clientX = touch.clientX;
        clientY = touch.clientY;
      } else {
        clientX = event.clientX;
        clientY = event.clientY;
      }

      const point = localPointFromSvg(svg, clientX, clientY);
      if (!point) {
        return null;
      }
      pointerYRef.current = point.y - margin.top;
      return point.x - margin.left;
    },
    [margin.left, margin.top]
  );

  return useChartGesture({
    canInteract,
    getChartX,
    resolveTooltipFromX,
    resolveIndexFromX,
  });
}
