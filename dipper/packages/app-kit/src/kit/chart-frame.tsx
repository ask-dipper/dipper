// What the kit's line and bar charts share: the axes, the hover, the tooltip, and the legend.
import { max, min, scaleLinear } from "d3";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { nameOf, numberIn, type ChartProps } from "./chart-props.ts";
import { fit, measurer, nameLabels, tickLabels, type Measure } from "./labels.ts";
import { EmptyState, Legend, NUMBERS, Tooltip } from "./pieces.tsx";

const EDGE = { top: 8, right: 12, bottom: 24 };
const TICK_GAP = 8;
/** The least height from one tick label to the next. */
const TICK_ROOM = 18;

/** Where the marks go: the space the legend and the axes leave. */
export interface Plot {
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly y: (value: number) => number;
  readonly ticks: readonly { readonly value: number; readonly label: string }[];
  readonly measure: Measure;
  readonly legend: RefObject<HTMLDivElement | null>;
  readonly legendHeight: number;
}

/** Draws again once the frame's font has loaded, since labels are measured in it. */
function useFonts(): void {
  const [, again] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => {
    // Not every browser that tests run in has fonts to load.
    const fonts: unknown = Reflect.get(document, "fonts");
    if (!(fonts instanceof EventTarget)) {
      return undefined;
    }
    fonts.addEventListener("loadingdone", again);
    return () => {
      fonts.removeEventListener("loadingdone", again);
    };
  }, []);
}

export function usePlot(chart: ChartProps, fromZero: boolean): Plot {
  const { rows, series, width, height } = chart;
  const legend = useRef<HTMLDivElement>(null);
  const [legendHeight, setLegendHeight] = useState(0);
  useFonts();
  // After every render, since the names, the width, and the font can each wrap it differently.
  useLayoutEffect(() => {
    setLegendHeight(legend.current?.offsetHeight ?? 0);
  });
  const values = rows.flatMap((row) => series.flatMap(({ key }) => numberIn(row, key) ?? []));
  const low = min(values) ?? 0;
  const high = max(values) ?? 1;
  const inner = Math.max(0, height - legendHeight - EDGE.top - EDGE.bottom);
  const y = scaleLinear()
    .domain(fromZero ? [Math.min(0, low), Math.max(0, high)] : [low, high])
    .nice(4)
    .range([inner, 0]);
  const measure = measurer();
  const most = width * 0.4;
  const apart = ({ length }: readonly number[]): boolean =>
    length < 2 || inner / (length - 1) >= TICK_ROOM;
  const ticks = [4, 3, 2].map((count) => y.ticks(count)).find(apart) ?? y.domain();
  const labels = tickLabels(ticks, chart).map((label) => fit(label, most, measure));
  const left = Math.ceil(Math.max(0, ...labels.map(measure))) + TICK_GAP;
  return {
    left,
    width: Math.max(0, width - left - EDGE.right),
    height: inner,
    y,
    ticks: ticks.map((value, index) => ({ value, label: labels[index] ?? "" })),
    measure,
    legend,
    legendHeight,
  };
}

const AXIS_TEXT: CSSProperties = {
  ...NUMBERS,
  fontSize: "var(--theme-size-caption)",
  fill: "var(--theme-text-3)",
};

interface FrameProps {
  readonly chart: ChartProps;
  readonly plot: Plot;
  /** The middle of a row's place along the plot. */
  readonly center: (index: number) => number;
  readonly children: (hovered: number | undefined) => ReactNode;
}

function Axes({ chart, plot, center }: Pick<FrameProps, "chart" | "plot" | "center">): ReactNode {
  const names = useMemo(
    () =>
      nameLabels({
        names: chart.rows.map((row) => nameOf(row, chart)),
        center,
        edges: [-plot.left, plot.width + EDGE.right],
        measure: plot.measure,
      }),
    [chart, plot, center],
  );
  return (
    <>
      {plot.ticks.map(({ value, label }) => (
        <g key={value} transform={`translate(0,${String(plot.y(value))})`}>
          <line x2={plot.width} stroke="var(--theme-chart-grid)" strokeDasharray="4 4" />
          <text x={-TICK_GAP} dy="0.32em" textAnchor="end" style={AXIS_TEXT}>
            {label}
          </text>
        </g>
      ))}
      {names.map(({ index, x, text }) => (
        <text key={index} x={x} y={plot.height + 17} textAnchor="middle" style={AXIS_TEXT}>
          {text}
        </text>
      ))}
    </>
  );
}

interface Hover {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

/**
 * The row nearest the pointer, and what follows the pointer to find it. A tap has no pointer to
 * follow, so the row it finds stays until the next tap elsewhere.
 */
function useHover({ chart: { rows }, plot: { left }, center }: Omit<FrameProps, "children">) {
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<Hover>();
  const follow = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      const distances = rows.map((_, index) => Math.abs(center(index) + left - at.x));
      const index = distances.indexOf(Math.min(...distances));
      setHover(index === -1 ? undefined : { index, ...at });
    },
    [center, left, rows],
  );
  const clear = useCallback(() => {
    setHover(undefined);
  }, []);
  const shown = hover !== undefined;
  useEffect(() => {
    if (!shown) {
      return undefined;
    }
    const away = ({ target }: Event): void => {
      if (!(target instanceof Node && svg.current?.contains(target) === true)) {
        clear();
      }
    };
    document.addEventListener("pointerdown", away);
    // A tap outside the frame says nothing in it, but takes its focus.
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("blur", away);
    };
  }, [shown, clear]);
  const handlers = {
    onPointerDown: follow,
    onPointerMove: follow,
    // The browser took the touch to scroll the page.
    onPointerCancel: clear,
    onPointerLeave: (event: PointerEvent<SVGSVGElement>) => {
      if (event.pointerType !== "touch") {
        clear();
      }
    },
  };
  return { svg, hover, handlers };
}

interface HoveredRowProps {
  readonly chart: ChartProps;
  readonly hover: Hover | undefined;
  readonly top: number;
}

function HoveredRow({ chart, hover, top }: HoveredRowProps): ReactNode {
  const { rows, series, formatY = String } = chart;
  const row = hover === undefined ? undefined : rows[hover.index];
  return hover === undefined || row === undefined ? null : (
    <Tooltip
      x={hover.x}
      y={hover.y + top}
      title={nameOf(row, chart)}
      rows={series.map(({ key, label, color }) => {
        const value = numberIn(row, key);
        return { label, color, value: value === undefined ? "–" : formatY(value) };
      })}
    />
  );
}

export function ChartFrame({ chart, plot, center, children }: FrameProps): ReactNode {
  const { rows, series, width, height } = chart;
  const { svg, hover, handlers } = useHover({ chart, plot, center });
  if (rows.length === 0) {
    return <EmptyState />;
  }
  return (
    <div style={{ position: "relative", width, height }}>
      {series.length > 1 ? (
        <div ref={plot.legend} style={{ paddingBottom: 8 }}>
          <Legend items={series} />
        </div>
      ) : null}
      <svg
        ref={svg}
        width={width}
        height={Math.max(0, height - plot.legendHeight)}
        style={{ display: "block" }}
        {...handlers}
      >
        <g transform={`translate(${String(plot.left)},${String(EDGE.top)})`}>
          <Axes chart={chart} plot={plot} center={center} />
          {children(hover?.index)}
        </g>
      </svg>
      <HoveredRow chart={chart} hover={hover} top={plot.legendHeight} />
    </div>
  );
}
