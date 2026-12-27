"use client";

import type { ReactNode } from "react";
import { chartCssVars, useChartStable, useTooltipData } from "../chart-context.tsx";
import type { ChartMarker } from "./marker-group.tsx";
import { markersNear, type MarkedRow } from "./near-markers.ts";

interface MarkerListProps {
  readonly marks: readonly MarkedRow[];
  /** The inspected row. */
  readonly index: number;
}

const MAX_TOOLTIP_MARKERS = 3;

const TITLE = "truncate font-semibold text-chart-tooltip-foreground text-label";

function MarkerTitle({ marker }: { readonly marker: ChartMarker }) {
  const { title, href } = marker;
  if (href === undefined || href === "") {
    return <div className={TITLE}>{title}</div>;
  }
  const arrow = (
    <span aria-hidden className="ml-1.5 text-caption text-chart-tooltip-muted">
      ↗
    </span>
  );
  return (
    <div className={TITLE}>
      {title}
      {arrow}
    </div>
  );
}

function MarkerRow({ marker }: { readonly marker: ChartMarker }) {
  return (
    <div className="flex items-start gap-2">
      <div
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: chartCssVars.markerBackground,
          border: `1px solid ${chartCssVars.markerBorder}`,
        }}
      >
        <span className="text-caption" style={{ color: chartCssVars.markerForeground }}>
          {marker.icon}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <MarkerTitle marker={marker} />
        <div className="truncate text-chart-tooltip-muted text-caption">{marker.description}</div>
      </div>
    </div>
  );
}

/** The markers on the row, then those close by under a heading that says only that they are near. */
function MarkerList({ marks, index }: MarkerListProps): ReactNode {
  const { here, nearby } = markersNear(marks, useChartStable(), index);
  const total = here.length + nearby.length;
  if (total === 0) {
    return null;
  }
  const own = here.slice(0, MAX_TOOLTIP_MARKERS);
  const close = nearby.slice(0, MAX_TOOLTIP_MARKERS - own.length);
  const hidden = total - own.length - close.length;
  const row = (marker: ChartMarker) => <MarkerRow key={marker.id} marker={marker} />;
  return (
    <div className="space-y-2 border-chart-tooltip-border border-t pt-2">
      {own.map(row)}
      {close.length > 0 ? (
        <div className="text-chart-tooltip-muted text-caption">Nearby</div>
      ) : null}
      {close.map(row)}
      {hidden > 0 ? (
        <div className="pl-7 text-chart-tooltip-muted text-caption">+{String(hidden)} more...</div>
      ) : null}
    </div>
  );
}

/** The hovered row's markers, in the chart's tooltip. */
export function MarkerTooltipContent({
  marks,
}: {
  readonly marks: readonly MarkedRow[];
}): ReactNode {
  const index = useTooltipData()?.index;
  return index === undefined ? null : <MarkerList index={index} marks={marks} />;
}

MarkerTooltipContent.displayName = "MarkerTooltipContent";
