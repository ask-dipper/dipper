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
import { useMemo, type ReactNode } from "react";
import {
  useChartStable,
  MarkerTooltipContent,
  MarkerGroup,
  type ChartMarker,
} from "@dipper/charts";
import { useReducedMotion } from "../motion.ts";
import { eventMarks } from "../data/event-marks.ts";
import { periodLabel } from "../data/periods.ts";
import type { ChartData } from "../data/series.ts";

/** Each marker's diameter, in pixels. */
const MARKER_SIZE = 22;

/**
 * The room a chart with markers leaves above its plot, in pixels: for a marker, and for the count
 * that sits on the top right of one holding several events.
 */
export const MARKER_ROOM = MARKER_SIZE + 14;

interface Mark {
  readonly index: number;
  readonly date: Date;
  readonly markers: readonly ChartMarker[];
}

/** The icons and the tooltip describe the same events on the chart's own dates. */
export function useEventMarks(
  events: readonly Event[] | undefined,
  data: ChartData,
  dates: DatasetResult["current"]["dates"],
  off = false,
): { readonly icons: ReactNode; readonly tooltip: ReactNode } | undefined {
  return useMemo(() => {
    if (events === undefined || !data.time || off) {
      return undefined;
    }
    const marks = eventMarks(events, data.rows, dates, data.granularity).map(
      ({ index, date, events: onBucket }) => ({
        index,
        date,
        markers: onBucket.map((event) => chartMarker(event, date)),
      }),
    );
    if (marks.length === 0) {
      return undefined;
    }
    // Scrubbing any hour of the marked day shows its events.
    const byDay = Map.groupBy(
      marks.flatMap(({ markers }) => markers),
      (marker) => marker.date.toDateString(),
    );
    return {
      icons: <EventMarkers key="events" marks={marks} />,
      tooltip: <MarkerTooltipContent byDay={byDay} />,
    };
  }, [events, data, dates, off]);
}

const TYPES: Readonly<Record<EventType, { readonly name: string; readonly Icon: LucideIcon }>> = {
  promotion: { name: "Promotion", Icon: Tag },
  launch: { name: "Launch", Icon: Rocket },
  price_change: { name: "Price change", Icon: BadgeDollarSign },
  outage: { name: "Outage", Icon: TriangleAlert },
  press: { name: "Press", Icon: Newspaper },
  other: { name: "Event", Icon: CalendarDays },
};

/** The marker for one event, on its bucket's own date so the tooltip finds it. */
function chartMarker(event: Event, date: Date): ChartMarker {
  const { name, Icon } = TYPES[event.type];
  const days = periodLabel({
    first: event.dates.start,
    last: event.dates.end ?? event.dates.start,
  });
  // The server checks links too. A link that isn't http or https is never followed.
  const link =
    event.link !== undefined && /^https?:\/\//i.test(event.link) ? event.link : undefined;
  return {
    id: event.id,
    date,
    icon: <Icon aria-hidden size={12} strokeWidth={2.25} />,
    title: event.title,
    description: `${name} · ${days}`,
    ...(link === undefined ? {} : { href: link }),
  };
}

/**
 * Draws each mark above its bucket. A line chart places buckets by date, and a bar chart by its
 * band. Hovering a marker shows its events in the chart's tooltip; several on one bucket fan out.
 */
export function EventMarkers({ marks }: { readonly marks: readonly Mark[] }): ReactNode {
  const { x: model, data, setTooltipData } = useChartStable();
  const reducedMotion = useReducedMotion();
  return marks.map(({ index, date, markers }) => {
    const point = data[index];
    if (point === undefined) {
      return null;
    }
    const x = model.at(point);
    const names = markers.map(({ title, description }) => `${title}, ${description}`);
    return (
      // The chart's SVG is hidden from screen readers, which read its table instead. The title
      // names the events too.
      <g key={date.toISOString()} data-events={markers.map((marker) => marker.id).join(" ")}>
        <title>{names.join("\n")}</title>
        <MarkerGroup
          x={x}
          y={-(MARKER_SIZE / 2 + 2)}
          markers={markers}
          size={MARKER_SIZE}
          reducedMotion={reducedMotion}
          onHover={(hovered) => {
            setTooltipData(hovered ? { point, index, x, yPositions: {} } : null);
          }}
        />
      </g>
    );
  });
}

// Bklit draws it after the hover layer, so the markers take the pointer.
EventMarkers.__isPostOverlay = true;
