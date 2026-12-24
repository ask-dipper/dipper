"use client";

import { localPoint } from "@visx/event";
import type { scaleLinear } from "@visx/scale";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { LineConfig, Margin, TooltipData, TooltipState } from "./chart-context.tsx";
import { useScheduledTooltip } from "./use-scheduled-tooltip.ts";
import { normalizeYAxisId } from "./y-axis-scales.ts";
import { nearestIndex, type XModel } from "./x-model.ts";

type ScaleLinear = ReturnType<typeof scaleLinear<number>>;
type Row = Record<string, unknown>;
type PlotEvent = React.MouseEvent<SVGGElement> | React.TouchEvent<SVGGElement>;

export interface ChartInteractionResult extends TooltipState {
  readonly interactionHandlers: {
    readonly onMouseMove: (event: React.MouseEvent<SVGGElement>) => void;
    readonly onMouseLeave: () => void;
    readonly onTouchStart: (event: React.TouchEvent<SVGGElement>) => void;
    readonly onTouchMove: (event: React.TouchEvent<SVGGElement>) => void;
    readonly onTouchEnd: () => void;
  };
  readonly interactionStyle: React.CSSProperties;
}

interface UseChartInteractionParams {
  readonly x: XModel;
  readonly yScale: ScaleLinear;
  readonly yScales: Record<string, ScaleLinear>;
  readonly data: Row[];
  readonly lines: LineConfig[];
  readonly margin: Margin;
  readonly canInteract: boolean;
  /** A series chart picks the row nearest across; a scatter plot the point nearest the pointer. */
  readonly mode: "time-series" | "scatter";
}

function chartPoint(
  event: PlotEvent,
  timeSeries: boolean,
): { readonly x: number; readonly y: number } | null {
  const svg = event.currentTarget.ownerSVGElement;
  if ("touches" in event) {
    const touch = event.touches[0];
    if (svg === null || touch === undefined) {
      return null;
    }
    const rect = svg.getBoundingClientRect();
    // The chart may be zoomed, as in a window on Home.
    const scale = rect.width > 0 && svg.clientWidth > 0 ? rect.width / svg.clientWidth : 1;
    return {
      x: (touch.clientX - rect.left) / scale - svg.clientLeft,
      y: (touch.clientY - rect.top) / scale - svg.clientTop,
    };
  }
  if (timeSeries) {
    return localPoint(event);
  }
  return svg === null ? null : localPoint(svg, event);
}

interface LookupContext {
  readonly data: readonly Row[];
  readonly x: XModel;
  readonly yPositionsOf: (row: Row) => Record<string, number>;
}

function findNearestIndex(
  ctx: LookupContext,
  target: { readonly x: number; readonly y: number },
): number {
  let best = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  ctx.data.forEach((row, index) => {
    const dx = ctx.x.at(row) - target.x;
    for (const y of Object.values(ctx.yPositionsOf(row))) {
      const distance = dx ** 2 + (y - target.y) ** 2;
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
  });
  return best;
}

function useYPositionsOf(
  lines: readonly LineConfig[],
  yScale: ScaleLinear,
  yScales: Record<string, ScaleLinear>,
) {
  return useCallback(
    (row: Row): Record<string, number> => {
      const positions: Record<string, number> = {};
      for (const { dataKey, yAxisId } of lines) {
        const value = row[dataKey];
        if (typeof value === "number") {
          const scale = yScales[normalizeYAxisId(yAxisId)] ?? yScale;
          positions[dataKey] = scale(value);
        }
      }
      return positions;
    },
    [lines, yScale, yScales],
  );
}

function useTooltipResolver(
  params: Pick<UseChartInteractionParams, "data" | "lines" | "mode" | "x" | "yScale" | "yScales">,
  pointerY: React.RefObject<number>,
): (pixelX: number) => TooltipData | null {
  const { data, lines, mode, x, yScale, yScales } = params;
  const nearestPoint = mode === "scatter";
  const yPositionsOf = useYPositionsOf(lines, yScale, yScales);

  return useCallback(
    (pixelX: number): TooltipData | null => {
      const index = nearestPoint
        ? findNearestIndex({ data, x, yPositionsOf }, { x: pixelX, y: pointerY.current })
        : nearestIndex(x, data, pixelX);
      const row = data[index];
      return row === undefined
        ? null
        : { point: row, index, x: x.at(row), yPositions: yPositionsOf(row) };
    },
    [data, nearestPoint, pointerY, x, yPositionsOf],
  );
}

export function useChartInteraction(params: UseChartInteractionParams): ChartInteractionResult {
  const { margin, canInteract, mode } = params;
  const timeSeries = mode === "time-series";
  const nearestPoint = mode === "scatter";
  const pointerY = useRef(0);
  const lastX = useRef<number | null>(null);
  const { tooltipData, setTooltipData, scheduleTooltip, clearTooltip } = useScheduledTooltip();
  const resolveTooltip = useTooltipResolver(params, pointerY);

  const handlePointer = useCallback(
    (event: PlotEvent) => {
      const point = canInteract ? chartPoint(event, timeSeries) : null;
      if (point === null) {
        return;
      }
      if (nearestPoint) {
        pointerY.current = point.y - margin.top;
      }
      const chartX = point.x - margin.left;
      lastX.current = chartX;
      const next = resolveTooltip(chartX);
      if (next !== null) {
        scheduleTooltip(next);
      }
    },
    [
      canInteract,
      margin.left,
      margin.top,
      nearestPoint,
      resolveTooltip,
      scheduleTooltip,
      timeSeries,
    ],
  );

  const handleLeave = useCallback(() => {
    lastX.current = null;
    clearTooltip();
  }, [clearTooltip]);

  useEffect(() => {
    if (timeSeries && canInteract && lastX.current !== null) {
      const next = resolveTooltip(lastX.current);
      if (next !== null) {
        scheduleTooltip(next);
      }
    }
  }, [canInteract, resolveTooltip, scheduleTooltip, timeSeries]);

  const interactionHandlers = useMemo(
    () => ({
      onMouseMove: handlePointer,
      onMouseLeave: handleLeave,
      onTouchStart: handlePointer,
      onTouchMove: handlePointer,
      onTouchEnd: handleLeave,
    }),
    [handleLeave, handlePointer],
  );
  const interactionStyle = { cursor: canInteract ? "crosshair" : "default", touchAction: "none" };
  return { tooltipData, setTooltipData, interactionHandlers, interactionStyle };
}
