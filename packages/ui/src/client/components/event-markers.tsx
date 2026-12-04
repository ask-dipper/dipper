// Event markers on a series chart over time (concept/business-context.md#what-uses-them):
// one icon per event type above its bucket, and the events' titles and days in the tooltip.
import type { DatasetResult, Event, EventType } from "@dipper/core/browser";
import {
  BadgeDollarSign,
  CalendarDays,
  Newspaper,
  Rocket,
  Tag,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useMemo, type ReactNode } from "react";
import { useChartStable } from "../charts/chart-context.tsx";
import type { XModel } from "../charts/x-model.ts";
import { MarkerTooltipContent, useActiveMarkers } from "../charts/markers/chart-markers.tsx";
import { MarkerGroup, type ChartMarker } from "../charts/markers/marker-group.tsx";
import { eventMarks, type EventMark } from "../data/event-marks.ts";
import { periodLabel } from "../data/periods.ts";
import type { ChartData } from "../data/series.ts";

/** Each marker's diameter, in pixels. */
const MARKER_SIZE = 22;

/**
 * The room a chart with markers leaves above its plot, in pixels: for a marker, and for the count
 * that sits on the top right of one holding several events.
 */
export const MARKER_ROOM = MARKER_SIZE + 14;

/** The events a chart over time marks, those in its own dates. None when `off`. */
export function useEventMarks(
  events: readonly Event[] | undefined,
  data: ChartData,
  dates: DatasetResult["current"]["dates"],
  off = false,
): EventMark[] {
  return useMemo(
    () =>
      events === undefined || !data.time || off
        ? []
        : eventMarks(events, data.rows, dates, data.granularity),
    [events, data, dates, off],
  );
}

const ICONS: Readonly<Record<EventType, LucideIcon>> = {
  promotion: Tag,
  launch: Rocket,
  price_change: BadgeDollarSign,
  outage: TriangleAlert,
  press: Newspaper,
  other: CalendarDays,
};

const TYPE_NAMES: Readonly<Record<EventType, string>> = {
  promotion: "Promotion",
  launch: "Launch",
  price_change: "Price change",
  outage: "Outage",
  press: "Press",
  other: "Event",
};

/** The event's kind and days, such as "Promotion · Nov 28 – Dec 1, 2025". */
function eventDescription(event: Event): string {
  const days = periodLabel({
    first: event.dates.start,
    last: event.dates.end ?? event.dates.start,
  });
  return `${TYPE_NAMES[event.type]} · ${days}`;
}

/** The marker for one event, on its bucket's own date so the tooltip finds it. */
function chartMarker(event: Event, date: Date): ChartMarker {
  const Icon = ICONS[event.type];
  // The server checks links too. A link that isn't http or https is never followed.
  const link =
    event.link !== undefined && /^https?:\/\//i.test(event.link) ? event.link : undefined;
  return {
    date,
    icon: <Icon aria-hidden size={12} strokeWidth={2.25} />,
    title: event.title,
    description: eventDescription(event),
    ...(link === undefined ? {} : { href: link }),
  };
}

/** Where a mark sits across the plot: in its bucket's band, or at its date. Only those x have events. */
function markX(x: XModel, mark: EventMark): number {
  if (x.kind === "category") {
    return (x.scale(mark.label) ?? 0) + x.scale.bandwidth() / 2;
  }
  return x.kind === "time" ? x.scale(mark.date) : 0;
}

/**
 * Draws each mark above its bucket. A line chart places buckets by date, and a bar chart by its
 * band. Hovering a marker shows its events in the chart's tooltip; several on one bucket fan out.
 */
export function EventMarkers({ marks }: { readonly marks: readonly EventMark[] }): ReactNode {
  const { x: model, innerHeight, margin, containerRef, data, setTooltipData } = useChartStable();
  // Opens the chart's tooltip on the mark's bucket while the pointer is on its icon, as scrubbing
  // to the bucket does, and closes it when the pointer leaves.
  const showBucket = useCallback(
    (mark: EventMark, x: number, hovered: boolean) => {
      const index = data.findIndex(
        (row) => row["date"] instanceof Date && row["date"].getTime() === mark.date.getTime(),
      );
      const point = data[index];
      if (!hovered) {
        setTooltipData(null);
      } else if (point !== undefined) {
        setTooltipData({ point, index, x, yPositions: {} });
      }
    },
    [data, setTooltipData],
  );
  return marks.map((mark) => {
    const x = markX(model, mark);
    const markers = mark.events.map((event) => chartMarker(event, mark.date));
    const names = mark.events.map((event) => `${event.title}, ${eventDescription(event)}`);
    return (
      // The chart's SVG is hidden from screen readers, which read its table instead. The title
      // names the events too.
      <g key={mark.date.toISOString()} data-events={mark.events.map((e) => e.id).join(" ")}>
        <title>{names.join("\n")}</title>
        <MarkerGroup
          x={x}
          y={-(MARKER_SIZE / 2 + 2)}
          markers={markers}
          size={MARKER_SIZE}
          animate={false}
          containerRef={containerRef}
          lineHeight={innerHeight}
          marginLeft={margin.left}
          marginTop={margin.top}
          onHover={(hovered) => {
            showBucket(mark, x, hovered !== null);
          }}
        />
      </g>
    );
  });
}

// Bklit draws it after the hover layer, so the markers take the pointer.
EventMarkers.__isPostOverlay = true;

/** The hovered bucket's events, under its values in the chart's tooltip. */
export function EventTooltip({ marks }: { readonly marks: readonly EventMark[] }): ReactNode {
  const markers = useMemo(
    () => marks.flatMap((mark) => mark.events.map((event) => chartMarker(event, mark.date))),
    [marks],
  );
  return <MarkerTooltipContent markers={useActiveMarkers(markers)} />;
}
