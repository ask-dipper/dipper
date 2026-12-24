"use client";

import type { ReactNode } from "react";
import { chartCssVars, useChartStable, useTooltipData } from "../chart-context.tsx";
import type { ChartMarker } from "./marker-group.tsx";
import { markersNear, type MarkedRow } from "./near-markers.ts";

interface MarkerListProps {
  readonly marks: readonly MarkedRow[];
  /** The inspected row. */
  readonly index: number;
  /** The most markers to list. A hover tooltip can't scroll, so it counts the rest. */
  readonly limit?: number | undefined;
  /** Whether a marker's title opens its page, where the pointer can reach it. */
  readonly links?: boolean | undefined;
}

const MAX_TOOLTIP_MARKERS = 3;

const TITLE = "truncate font-chart-strong text-chart-tooltip-foreground text-chart-body";

function MarkerTitle({ marker, links }: { readonly marker: ChartMarker; readonly links: boolean }) {
  const { title, href } = marker;
  if (href === undefined || href === "") {
    return <div className={TITLE}>{title}</div>;
  }
  const arrow = (
    <span aria-hidden className="ml-1.5 text-chart-caption text-chart-tooltip-muted">
      ↗
    </span>
  );
  return links ? (
    <a
      className={`${TITLE} block hover:underline`}
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {title}
      {arrow}
    </a>
  ) : (
    <div className={TITLE}>
      {title}
      {arrow}
    </div>
  );
}

function MarkerRow({ marker, links }: { readonly marker: ChartMarker; readonly links: boolean }) {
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
        <MarkerTitle links={links} marker={marker} />
        <div className="truncate text-chart-tooltip-muted text-chart-caption">
          {marker.description}
        </div>
      </div>
    </div>
  );
}

/** The markers on the row, then those close by under a heading that says only that they are near. */
export function MarkerList({
  marks,
  index,
  limit = Number.POSITIVE_INFINITY,
  links = false,
}: MarkerListProps): ReactNode {
  const { here, nearby } = markersNear(marks, useChartStable(), index);
  const total = here.length + nearby.length;
  if (total === 0) {
    return null;
  }
  const own = here.slice(0, limit);
  const close = nearby.slice(0, limit - own.length);
  const hidden = total - own.length - close.length;
  const row = (marker: ChartMarker) => <MarkerRow key={marker.id} links={links} marker={marker} />;
  return (
    <div className="space-y-2 border-chart-tooltip-border border-t pt-2">
      {own.map(row)}
      {close.length > 0 ? (
        <div className="text-chart-tooltip-muted text-chart-caption">Nearby</div>
      ) : null}
      {close.map(row)}
      {hidden > 0 ? (
        <div className="pl-7 text-chart-tooltip-muted text-chart-caption">
          +{String(hidden)} more...
        </div>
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
  return index === undefined ? null : (
    <MarkerList index={index} limit={MAX_TOOLTIP_MARKERS} marks={marks} />
  );
}

MarkerTooltipContent.displayName = "MarkerTooltipContent";
