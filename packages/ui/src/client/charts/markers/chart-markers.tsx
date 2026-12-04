"use client";

import { type ReactNode, useMemo } from "react";
import { chartCssVars, useChartHover } from "../chart-context.tsx";
import type { ChartMarker } from "./marker-group.tsx";

export interface MarkerTooltipContentProps {
  readonly markers: readonly ChartMarker[];
}

const MAX_TOOLTIP_MARKERS = 2;

function parseMarkerDate(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === "string" || typeof value === "number") {
    return new Date(value);
  }
  return new Date(Number.NaN);
}

function MarkerTooltipRow({ marker }: { readonly marker: ChartMarker }): ReactNode {
  const isClickable = marker.href !== undefined && marker.href !== "";
  const bg =
    marker.color !== undefined && marker.color !== ""
      ? marker.color
      : chartCssVars.markerBackground;
  return (
    <div className="flex items-start gap-2">
      <div
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
        style={{ backgroundColor: bg, border: `1px solid ${chartCssVars.markerBorder}` }}
      >
        <span className="text-xs" style={{ color: chartCssVars.markerForeground }}>
          {marker.icon}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        {marker.content ?? (
          <>
            <div className="flex items-center gap-1.5 truncate font-chart-strong text-chart-tooltip-foreground text-chart-body">
              {marker.title}
              {isClickable ? (
                <span className="text-chart-caption text-chart-tooltip-muted">↗</span>
              ) : null}
            </div>
            {marker.description !== undefined && marker.description !== "" ? (
              <div className="truncate text-chart-tooltip-muted text-chart-caption">
                {marker.description}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

export function MarkerTooltipContent({ markers }: MarkerTooltipContentProps): ReactNode {
  if (markers.length === 0) {
    return null;
  }
  const visibleMarkers = markers.slice(0, MAX_TOOLTIP_MARKERS);
  const hiddenCount = markers.length - MAX_TOOLTIP_MARKERS;

  return (
    <div className="mt-2 space-y-2 border-chart-tooltip-border border-t pt-2">
      {visibleMarkers.map((marker) => (
        <MarkerTooltipRow key={marker.title} marker={marker} />
      ))}
      {hiddenCount > 0 ? (
        <div className="pl-7 text-chart-tooltip-muted text-chart-caption">
          +{String(hiddenCount)} more...
        </div>
      ) : null}
    </div>
  );
}

/** Hook to get active markers for tooltip. */
export function useActiveMarkers(items: readonly ChartMarker[]): ChartMarker[] {
  const { tooltipData } = useChartHover();
  return useMemo(() => {
    if (tooltipData === null) {
      return [];
    }
    const dateKey = parseMarkerDate(tooltipData.point["date"]).toDateString();
    return items.filter((m) => m.date.toDateString() === dateKey);
  }, [tooltipData, items]);
}

MarkerTooltipContent.displayName = "MarkerTooltipContent";
