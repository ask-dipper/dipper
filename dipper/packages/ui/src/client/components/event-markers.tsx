// Event markers on a series chart over time (concept/business-context.md#what-uses-them), and the
// dates its layers mark (concept/apps.md#chart-layers), drawn the same way:
// one icon per event type above its bucket, and the events' titles and days in the tooltip, there
// and on the buckets close by.
import {
  lastDay,
  type ChartData,
  type ChartLayer,
  type DatasetResult,
  type Event,
  type EventType,
} from "@dipper/core/browser";
import {
  BadgeDollarSign,
  CalendarDays,
  Flag,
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
import { eventMarks, type Dated } from "../data/event-marks.ts";
import { periodLabel } from "../data/periods.ts";
import { sourced } from "./layer-marks.tsx";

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
    const items = [...(events ?? []).map(ofEvent), ...(data.layers ?? []).flatMap(ofLayer)];
    if (items.length === 0 || !data.time || off) {
      return undefined;
    }
    const marks = eventMarks(items, data.rows, dates, data.granularity).map(
      ({ index, date, events: onBucket }) => ({
        index,
        date,
        markers: onBucket.map(({ marker }) => ({ ...marker, date })),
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

/** What to mark on its days. Its marker takes its bucket's own date, so the tooltip finds it. */
interface Marked extends Dated {
  readonly marker: Omit<ChartMarker, "date">;
}

function ofLayer(layer: ChartLayer): Marked[] {
  return layer.markers.map(({ day, text }, index) => ({
    first: day,
    last: day,
    marker: {
      id: `${layer.key}-${String(index)}`,
      icon: <Flag aria-hidden size={12} strokeWidth={2.25} />,
      title: text,
      description: `${sourced(layer)} · ${periodLabel({ first: day, last: day })}`,
    },
  }));
}

function ofEvent(event: Event): Marked {
  const { name, Icon } = TYPES[event.type];
  const days = { first: event.dates.start, last: lastDay(event) };
  // The server checks links too. A link that isn't http or https is never followed.
  const link =
    event.link !== undefined && /^https?:\/\//i.test(event.link) ? event.link : undefined;
  return {
    ...days,
    marker: {
      id: event.id,
      icon: <Icon aria-hidden size={12} strokeWidth={2.25} />,
      title: event.title,
      description: `${name} · ${periodLabel(days)}`,
      ...(link === undefined ? {} : { href: link }),
    },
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
