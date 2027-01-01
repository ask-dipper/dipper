// The dates a series chart's layers mark (concept/apps.md#chart-layers): a flag above each one's
// bucket, and their names and days in the tooltip, there and on the buckets close by.
import {
  type ChartData,
  type ChartLayer,
  type DatasetResult,
  periodLabel,
} from "@dipper/core/browser";
import { Flag } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import {
  markersNear,
  MarkerButtons,
  MarkerGroup,
  MarkerTooltipContent,
  useChartStable,
  useTooltipData,
  type ChartMarker,
  type MarkedRow,
} from "@dipper/charts";
import { useReducedMotion } from "../motion.ts";
import { dateMarks, type Dated } from "../data/date-marks.ts";
import { sourced } from "./layer-marks.tsx";

/** Each marker's diameter, in pixels. */
const MARKER_SIZE = 22;

/**
 * The room a chart with markers leaves above its plot, in pixels: for a marker, and for the count
 * that sits on the top right of one holding several dates.
 */
export const MARKER_ROOM = MARKER_SIZE + 14;

interface Mark extends MarkedRow {
  readonly date: Date;
}

/** The marked dates: their icons and tooltip content. */
interface LayerMarks {
  readonly icons: ReactNode;
  readonly tooltip: ReactNode;
}

/** The icons and the tooltip describe the same dates on the chart's own buckets. */
export function useLayerMarks(
  data: ChartData,
  dates: DatasetResult["current"]["dates"],
  off = false,
): LayerMarks | undefined {
  return useMemo(() => {
    const items = (data.layers ?? []).flatMap(ofLayer);
    if (items.length === 0 || !data.time || off) {
      return undefined;
    }
    const marks = dateMarks(items, data.rows, dates, data.granularity).map(
      ({ index, date, items: onBucket }) => ({
        index,
        date,
        markers: onBucket.map(({ marker }) => ({ ...marker, date })),
      }),
    );
    if (marks.length === 0) {
      return undefined;
    }
    return {
      icons: <LayerMarkers key="layer-dates" marks={marks} />,
      tooltip: <MarkerTooltipContent marks={marks} />,
    };
  }, [data, dates, off]);
}

/** What to mark on its day. Its marker takes its bucket's own date, so the tooltip finds it. */
interface Marked extends Dated {
  readonly marker: Omit<ChartMarker, "date">;
}

function ofLayer(layer: ChartLayer): Marked[] {
  return layer.markers.map(({ day, text }, index) => ({
    day,
    marker: {
      id: `${layer.key}-${String(index)}`,
      icon: <Flag aria-hidden size={12} strokeWidth={2.25} />,
      title: text,
      description: `${sourced(layer)} · ${periodLabel({ first: day, last: day })}`,
    },
  }));
}

const MARKER_Y = -(MARKER_SIZE / 2 + 2);

/** What a mark holds, in words: each date's name, layer and day. */
const namesOf = ({ markers }: MarkedRow): string[] =>
  markers.map(({ title, description }) => `${title}, ${description}`);

/**
 * Draws each mark above its bucket. A line chart places buckets by date, and a bar chart by its
 * band. Hovering or focusing a marker shows its dates in the chart's tooltip; several on one
 * bucket fan out under the pointer.
 */
function LayerMarkers({ marks }: { readonly marks: readonly Mark[] }): ReactNode {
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
        // below instead. The title names the dates too.
        <g key={key} data-markers={mark.markers.map((marker) => marker.id).join(" ")}>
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
        label="Marked dates. Use left and right arrows to move between them."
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
LayerMarkers.__isPostOverlay = true;
