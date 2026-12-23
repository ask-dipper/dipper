// @dipper/kit: the pieces most custom code needs, drawn as Dipper draws them
// (concept/custom-components.md#the-look). Every color, radius, and font is a token, so they follow
// the person's light or dark mode and accent.
import { line, max, min, scaleBand, scaleLinear, scalePoint } from "d3";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";

const NUMBERS: CSSProperties = { fontVariantNumeric: "tabular-nums" };

const PANEL: CSSProperties = {
  background: "var(--theme-popover)",
  color: "var(--theme-text)",
  border: "1px solid var(--theme-border-faint)",
  borderRadius: "var(--theme-radius-chip)",
  boxShadow: "var(--theme-shadow-pop)",
  padding: "8px 10px",
  fontSize: 12.5,
  lineHeight: 1.4,
};

/**
 * A color a canvas can draw, for libraries that don't read CSS variables: resolveColor of
 * "var(--theme-text)" is rgb(31, 36, 48) in light mode. Resolve again when the mode changes
 * (useDarkMode).
 */
export function resolveColor(color: string): string {
  const probe = document.createElement("span");
  probe.style.color = color;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  return resolved;
}

/** Whether the person has dark mode on, which can change while the card is open. */
export function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useLayoutEffect(() => {
    const observer = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains("dark"));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
    };
  }, []);
  return dark;
}

export interface TooltipRow {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly color?: string | undefined;
}

interface TooltipProps {
  /** Where the pointer is, in pixels from the corner of the nearest positioned parent. */
  readonly x: number;
  readonly y: number;
  readonly title?: ReactNode;
  readonly rows?: readonly TooltipRow[];
  readonly children?: ReactNode;
}

/** A panel beside the pointer. It stays inside the component. */
export function Tooltip({ x, y, title, rows = [], children }: TooltipProps): ReactNode {
  const own = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: x + 12, top: y + 12 });
  useLayoutEffect(() => {
    const box = own.current;
    const around = box?.offsetParent;
    if (box === null || !(around instanceof HTMLElement)) {
      return;
    }
    const left = x + 12 + box.offsetWidth > around.clientWidth ? x - 12 - box.offsetWidth : x + 12;
    const top = Math.min(y + 12, around.clientHeight - box.offsetHeight);
    setPlace({ left: Math.max(0, left), top: Math.max(0, top) });
  }, [x, y]);
  return (
    <div
      ref={own}
      role="tooltip"
      style={{ ...PANEL, ...place, position: "absolute", pointerEvents: "none", zIndex: 10 }}
    >
      {title === undefined ? null : (
        <div style={{ color: "var(--theme-text-2)", marginBottom: 4 }}>{title}</div>
      )}
      {rows.map((row, index) => (
        <div key={index} style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {row.color === undefined ? null : <Swatch color={row.color} />}
          <span style={{ color: "var(--theme-text-2)" }}>{row.label}</span>
          <span style={{ ...NUMBERS, marginLeft: "auto", paddingLeft: 12, fontWeight: 600 }}>
            {row.value}
          </span>
        </div>
      ))}
      {children}
    </div>
  );
}

function Swatch({ color }: { readonly color: string }): ReactNode {
  return (
    <span
      aria-hidden="true"
      style={{ width: 8, height: 8, flex: "none", borderRadius: 2, background: color }}
    />
  );
}

export interface Series {
  /** The row's key, such as orders.net_revenue. */
  readonly key: string;
  readonly label: string;
  /** A CSS color. seriesColor(label) gives the theme's. */
  readonly color: string;
  /** Draws a line dashed, such as a target or the previous period. */
  readonly dashed?: boolean;
}

/** The series' names beside their colors. */
export function Legend({
  items,
}: {
  readonly items: readonly Pick<Series, "label" | "color">[];
}): ReactNode {
  return (
    <ul
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "4px 14px",
        margin: 0,
        padding: 0,
        listStyle: "none",
        fontSize: 12.5,
        color: "var(--theme-text-2)",
      }}
    >
      {items.map(({ label, color }) => (
        <li key={label} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Swatch color={color} />
          {label}
        </li>
      ))}
    </ul>
  );
}

interface ChangeNumberProps {
  /** The value as it reads, such as format(row[column.name], column). */
  readonly value: ReactNode;
  readonly current?: number | null | undefined;
  readonly previous?: number | null | undefined;
  /** Which way is good. Neither is colored when it is neutral. */
  readonly better?: "higher" | "lower" | "neutral" | undefined;
  /** What follows the change, such as "vs last year". */
  readonly note?: ReactNode;
}

function changeColor(change: number, better: ChangeNumberProps["better"]): string {
  if (change === 0 || better === "neutral") {
    return "var(--theme-neutral)";
  }
  return change > 0 === (better !== "lower") ? "var(--theme-good)" : "var(--theme-bad)";
}

/** The change as a fraction, or undefined when there is nothing to compare it with. */
function changeOf({ current, previous }: ChangeNumberProps): number | undefined {
  return typeof current === "number" && typeof previous === "number" && previous !== 0
    ? (current - previous) / Math.abs(previous)
    : undefined;
}

const PERCENT = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

/** A large number, with how far it moved from the period before. */
export function ChangeNumber(props: ChangeNumberProps): ReactNode {
  const change = changeOf(props);
  return (
    <div>
      <div style={{ ...NUMBERS, fontSize: 28, fontWeight: 600, lineHeight: 1.15 }}>
        {props.value}
      </div>
      {change === undefined ? null : (
        <div style={{ ...NUMBERS, marginTop: 4, fontSize: 12.5, color: "var(--theme-text-3)" }}>
          <span style={{ color: changeColor(change, props.better), fontWeight: 500 }}>
            {change === 0 ? "" : change > 0 ? "▲ " : "▼ "}
            {PERCENT.format(Math.abs(change))}
          </span>{" "}
          {props.note}
        </div>
      )}
    </div>
  );
}

/** What to show when there is nothing to draw. */
export function EmptyState({
  title = "No data matches these filters.",
  children,
}: {
  readonly title?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div
      style={{
        display: "flex",
        height: "100%",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        textAlign: "center",
      }}
    >
      <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: "var(--theme-text-2)" }}>
        {title}
      </p>
      {children === undefined ? null : (
        <div style={{ fontSize: 12.5, color: "var(--theme-text-3)" }}>{children}</div>
      )}
    </div>
  );
}

type ChartRow = Readonly<Record<string, string | number | boolean | null>>;

export interface ChartProps {
  readonly rows: readonly ChartRow[];
  /** The key of the row's name or date. */
  readonly x: string;
  readonly series: readonly Series[];
  readonly width: number;
  readonly height: number;
  /** Writes an x value on the axis and in the tooltip. */
  readonly formatX?: (value: ChartRow[string]) => string;
  readonly formatY?: (value: number) => string;
  /** Writes a value on the axis. formatY when left out. */
  readonly formatTick?: (value: number) => string;
}

const EDGE = { top: 8, right: 12, bottom: 24, left: 52 };
const LEGEND_HEIGHT = 26;

const numberIn = (row: ChartRow, key: string): number | undefined => {
  const value = row[key];
  return typeof value === "number" ? value : undefined;
};

interface Plot {
  readonly width: number;
  readonly height: number;
  readonly y: (value: number) => number;
  readonly ticks: readonly number[];
}

function plotOf({ rows, series, width, height }: ChartProps, zero: boolean): Plot {
  const values = rows.flatMap((row) => series.flatMap(({ key }) => numberIn(row, key) ?? []));
  const low = min(values) ?? 0;
  const high = max(values) ?? 1;
  const inner = {
    width: Math.max(0, width - EDGE.left - EDGE.right),
    height: Math.max(0, height - EDGE.top - EDGE.bottom - (series.length > 1 ? LEGEND_HEIGHT : 0)),
  };
  const y = scaleLinear()
    .domain([zero ? Math.min(0, low) : low, zero ? Math.max(0, high) : high])
    .nice(4)
    .range([inner.height, 0]);
  return { ...inner, y, ticks: y.ticks(4) };
}

/** The x values that have room for a label. */
function labelled(count: number, width: number): (index: number) => boolean {
  const every = Math.max(1, Math.ceil((count * 72) / Math.max(1, width)));
  return (index) => index % every === 0;
}

const AXIS_TEXT: CSSProperties = { ...NUMBERS, fontSize: 11.5, fill: "var(--theme-text-3)" };

interface FrameProps {
  readonly chart: ChartProps;
  readonly plot: Plot;
  readonly center: (index: number) => number;
  readonly children: (hovered: number | undefined) => ReactNode;
}

function Axes({ chart, plot, center }: Pick<FrameProps, "chart" | "plot" | "center">): ReactNode {
  const { rows, x, formatX = String, formatY = String, formatTick = formatY } = chart;
  const shows = labelled(rows.length, plot.width);
  return (
    <>
      {plot.ticks.map((tick) => (
        <g key={tick} transform={`translate(0,${String(plot.y(tick))})`}>
          <line x2={plot.width} stroke="var(--theme-chart-grid)" />
          <text x={-8} dy="0.32em" textAnchor="end" style={AXIS_TEXT}>
            {formatTick(tick)}
          </text>
        </g>
      ))}
      {rows.map((row, index) =>
        shows(index) ? (
          <text
            key={index}
            x={center(index)}
            y={plot.height + 17}
            textAnchor="middle"
            style={AXIS_TEXT}
          >
            {formatX(row[x] ?? null)}
          </text>
        ) : null,
      )}
    </>
  );
}

interface Hover {
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

/** The row nearest the pointer, and what follows the pointer to find it. */
function useHover({ chart: { rows }, center }: Pick<FrameProps, "chart" | "center">) {
  const [hover, setHover] = useState<Hover>();
  const onMove = useCallback(
    (event: PointerEvent<SVGSVGElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      const distances = rows.map((_, index) => Math.abs(center(index) + EDGE.left - at.x));
      const index = distances.indexOf(Math.min(...distances));
      setHover(index === -1 ? undefined : { index, ...at });
    },
    [center, rows],
  );
  const onLeave = useCallback(() => {
    setHover(undefined);
  }, []);
  return { hover, onMove, onLeave };
}

function HoveredRow({ chart, hover }: { chart: ChartProps; hover: Hover | undefined }): ReactNode {
  const { rows, x, series, formatX = String, formatY = String } = chart;
  const row = hover === undefined ? undefined : rows[hover.index];
  return hover === undefined || row === undefined ? null : (
    <Tooltip
      x={hover.x}
      y={hover.y}
      title={formatX(row[x] ?? null)}
      rows={series.map(({ key, label, color }) => {
        const value = numberIn(row, key);
        return { label, color, value: value === undefined ? "–" : formatY(value) };
      })}
    />
  );
}

/** The axes, the hover, the tooltip, and the legend, which both charts share. */
function ChartFrame({ chart, plot, center, children }: FrameProps): ReactNode {
  const { rows, series, width, height } = chart;
  const { hover, onMove, onLeave } = useHover({ chart, center });
  const legend = series.length > 1;
  if (rows.length === 0) {
    return <EmptyState />;
  }
  return (
    <div style={{ position: "relative", width, height }}>
      {legend ? <Legend items={series} /> : null}
      <svg
        width={width}
        height={height - (legend ? LEGEND_HEIGHT : 0)}
        style={{ display: "block" }}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
      >
        <g transform={`translate(${String(EDGE.left)},${String(EDGE.top)})`}>
          <Axes chart={chart} plot={plot} center={center} />
          {children(hover?.index)}
        </g>
      </svg>
      <HoveredRow chart={chart} hover={hover} />
    </div>
  );
}

/** Lines over time. A missing value breaks the line instead of reading as zero. */
export function LineChart(props: ChartProps): ReactNode {
  const { rows, series } = props;
  const plot = plotOf(props, false);
  const position = scalePoint<number>()
    .domain(rows.map((_, index) => index))
    .range([0, plot.width]);
  const center = (index: number): number => position(index) ?? 0;
  return (
    <ChartFrame chart={props} plot={plot} center={center}>
      {(hovered) => (
        <>
          {hovered === undefined ? null : (
            <line
              x1={center(hovered)}
              x2={center(hovered)}
              y2={plot.height}
              stroke="var(--theme-border-strong)"
            />
          )}
          {series.map(({ key, color, dashed = false }) => (
            <path
              key={key}
              d={
                line<ChartRow>()
                  .defined((row) => numberIn(row, key) !== undefined)
                  .x((_, index) => center(index))
                  .y((row) => plot.y(numberIn(row, key) ?? 0))(rows) ?? undefined
              }
              fill="none"
              stroke={color}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={dashed ? "4 4" : undefined}
            />
          ))}
        </>
      )}
    </ChartFrame>
  );
}

/** Bars from zero, side by side when there are several series. */
export function BarChart(props: ChartProps): ReactNode {
  const { rows, series } = props;
  const plot = plotOf(props, true);
  const groups = scaleBand<number>()
    .domain(rows.map((_, index) => index))
    .range([0, plot.width])
    .padding(0.28);
  const bars = scaleBand()
    .domain(series.map(({ key }) => key))
    .range([0, groups.bandwidth()])
    .paddingInner(0.08);
  const zero = plot.y(0);
  return (
    <ChartFrame
      chart={props}
      plot={plot}
      center={(index) => (groups(index) ?? 0) + groups.bandwidth() / 2}
    >
      {(hovered) =>
        rows.map((row, index) => (
          <g
            key={index}
            transform={`translate(${String(groups(index) ?? 0)},0)`}
            opacity={hovered === undefined || hovered === index ? 1 : 0.55}
          >
            {series.map(({ key, color }) => {
              const value = numberIn(row, key);
              const y = value === undefined ? zero : plot.y(value);
              return (
                <rect
                  key={key}
                  x={bars(key)}
                  y={Math.min(y, zero)}
                  width={Math.min(bars.bandwidth(), 64)}
                  height={Math.abs(zero - y)}
                  rx={3}
                  fill={color}
                />
              );
            })}
          </g>
        ))
      }
    </ChartFrame>
  );
}
