"use client";

import type { ReactNode } from "react";
import { chartCssVars, useTooltipData } from "../chart-context.tsx";
import type { ChartMarker } from "./marker-group.tsx";

interface MarkerTooltipContentProps {
  readonly byDay: ReadonlyMap<string, readonly ChartMarker[]>;
}

const MAX_TOOLTIP_MARKERS = 2;

function MarkerTooltipRow({ marker }: { readonly marker: ChartMarker }): ReactNode {
  const isClickable = marker.href !== undefined && marker.href !== "";
  return (
    <div className="flex items-start gap-2">
      <div
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: chartCssVars.markerBackground,
          border: `1px solid ${chartCssVars.markerBorder}`,
        }}
      >
        <span className="text-xs" style={{ color: chartCssVars.markerForeground }}>
          {marker.icon}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 truncate font-chart-strong text-chart-tooltip-foreground text-chart-body">
          {marker.title}
          {isClickable ? (
            <span className="text-chart-caption text-chart-tooltip-muted">↗</span>
          ) : null}
        </div>
        <div className="truncate text-chart-tooltip-muted text-chart-caption">
          {marker.description}
        </div>
      </div>
    </div>
  );
}

export function MarkerTooltipContent({ byDay }: MarkerTooltipContentProps): ReactNode {
  const date = useTooltipData()?.point["date"];
  const markers = date instanceof Date ? byDay.get(date.toDateString()) : undefined;
  if (markers === undefined) {
    return null;
  }
  const visibleMarkers = markers.slice(0, MAX_TOOLTIP_MARKERS);
  const hiddenCount = markers.length - MAX_TOOLTIP_MARKERS;

  return (
    <div className="mt-2 space-y-2 border-chart-tooltip-border border-t pt-2">
      {visibleMarkers.map((marker) => (
        <MarkerTooltipRow key={marker.id} marker={marker} />
      ))}
      {hiddenCount > 0 ? (
        <div className="pl-7 text-chart-tooltip-muted text-chart-caption">
          +{String(hiddenCount)} more...
        </div>
      ) : null}
    </div>
  );
}

MarkerTooltipContent.displayName = "MarkerTooltipContent";
