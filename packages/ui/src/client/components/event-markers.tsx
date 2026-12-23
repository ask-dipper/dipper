// Event markers on a series chart over time (concept/business-context.md#what-uses-them):
// one icon per event type above its bucket, and the events' titles and days in the tooltip, there
// and on the buckets close by.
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
  markersNear,
  MarkerButtons,
  MarkerGroup,
  MarkerList,
  MarkerTooltipContent,
  useChartStable,
  useTooltipData,
  type ChartMarker,
  type MarkedRow,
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

interface Mark extends MarkedRow {
  readonly date: Date;
}

/** A chart's events: their icons, and what the tooltip and a selected point say of them. */
interface EventMarks {
  readonly icons: ReactNode;
  readonly tooltip: ReactNode;
  /** Every event on this row and close by, with its link. */
  readonly at: (index: number) => ReactNode;
}

/** The icons and the tooltip describe the same events on the chart's own dates. */
export function useEventMarks(
  events: readonly Event[] | undefined,
  data: ChartData,
  dates: DatasetResult["current"]["dates"],
  off = false,
): EventMarks | undefined {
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
    return {
      icons: <EventMarkers key="events" marks={marks} />,
      tooltip: <MarkerTooltipContent marks={marks} />,
      at: (index) => <MarkerList index={index} links marks={marks} />,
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

const MARKER_Y = -(MARKER_SIZE / 2 + 2);

/** What a mark holds, in words: each event's title, type and days. */
const namesOf = ({ markers }: MarkedRow): string[] =>
  markers.map(({ title, description }) => `${title}, ${description}`);

/**
 * Draws each mark above its bucket. A line chart places buckets by date, and a bar chart by its
 * band. Hovering or focusing a marker shows its events in the chart's tooltip; several on one
 * bucket fan out under the pointer.
 */
function EventMarkers({ marks }: { readonly marks: readonly Mark[] }): ReactNode {
  const chart = useChartStable();
  const { x: model, data, setTooltipData } = chart;
  const inspected = useTooltipData()?.index;
  const near = useMemo(() => {
    const found = inspected === undefined ? undefined : markersNear(marks, chart, inspected);
    return new Set([...(found?.here ?? []), ...(found?.nearby ?? [])]);
  }, [marks, chart, inspected]);
  const reducedMotion = useReducedMotion();
  const placed = marks.flatMap((mark) => {
    const point = data[mark.index];
    if (point === undefined) {
      return [];
    }
    const x = model.at(point);
    const show = () => {
      setTooltipData({ point, index: mark.index, x, yPositions: {} });
    };
    return { mark, x, show, key: mark.date.toISOString() };
  });
  const hide = () => {
    setTooltipData(null);
  };
  return (
    <>
      {placed.map(({ mark, x, show, key }) => (
        // The chart's SVG is hidden from screen readers, which read its table and the buttons
        // below instead. The title names the events too.
        <g key={key} data-events={mark.markers.map((marker) => marker.id).join(" ")}>
          <title>{namesOf(mark).join("\n")}</title>
          <MarkerGroup
            x={x}
            y={MARKER_Y}
            markers={mark.markers}
            size={MARKER_SIZE}
            reducedMotion={reducedMotion}
            near={mark.markers.some((marker) => near.has(marker))}
            onHover={(hovered) => {
              (hovered ? show : hide)();
            }}
          />
        </g>
      ))}
      <MarkerButtons
        label="Events. Use left and right arrows to move between them."
        size={MARKER_SIZE}
        onBlur={hide}
        buttons={placed.map(({ mark, x, show, key }) => ({
          key,
          x,
          y: MARKER_Y,
          label: namesOf(mark).join("; "),
          onFocus: show,
        }))}
      />
    </>
  );
}

// Bklit draws it after the hover layer, so the markers take the pointer.
EventMarkers.__isPostOverlay = true;
