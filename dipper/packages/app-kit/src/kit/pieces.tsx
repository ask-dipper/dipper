// The kit's small pieces: a tooltip, a legend, a number with its change, and an empty state. Their
// sizes copy Dipper's own (packages/charts/src/tooltip, packages/ui's chart-legend.tsx and
// tile-states.tsx), which this package can't import.
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export const NUMBERS: CSSProperties = { fontVariantNumeric: "tabular-nums" };

const PANEL: CSSProperties = {
  position: "absolute",
  zIndex: 10,
  boxSizing: "border-box",
  // Its own width, not what is left beside the pointer, so near an edge it flips instead of wrapping.
  width: "max-content",
  minWidth: 140,
  maxWidth: "100%",
  background: "var(--theme-popover)",
  color: "var(--theme-text)",
  border: "1px solid var(--theme-border)",
  borderRadius: "var(--theme-radius-chip)",
  boxShadow: "var(--theme-shadow-pop)",
  padding: "10px 12px",
  fontSize: "var(--theme-size-label)",
  lineHeight: 1.4,
  pointerEvents: "none",
};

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
    <div ref={own} role="tooltip" style={{ ...PANEL, ...place }}>
      {title === undefined ? null : (
        <div
          style={{
            marginBottom: 8,
            fontSize: "var(--theme-size-caption)",
            fontWeight: 600,
            lineHeight: 1.35,
          }}
        >
          {title}
        </div>
      )}
      <div style={{ display: "grid", gap: 6 }}>
        {rows.map((row, index) => (
          <div key={index} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {row.color === undefined ? null : (
              <span aria-hidden="true" style={{ ...DOT, background: row.color }} />
            )}
            <span style={{ color: "var(--theme-text-3)" }}>{row.label}</span>
            <span style={{ ...NUMBERS, marginLeft: "auto", paddingLeft: 8, fontWeight: 600 }}>
              {row.value}
            </span>
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}

const DOT: CSSProperties = { width: 10, height: 10, flex: "none", borderRadius: "50%" };

export interface Series {
  /** The row's key, such as orders.net_revenue. */
  readonly key: string;
  readonly label: string;
  /** A CSS color. seriesColor(label) gives the theme's. */
  readonly color: string;
  /** Draws a line dashed, such as a target or the previous period. */
  readonly dashed?: boolean;
}

const LEGEND: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "4px 16px",
  margin: 0,
  padding: 0,
  listStyle: "none",
  fontSize: "var(--theme-size-caption)",
  lineHeight: 4 / 3,
  color: "var(--theme-text-2)",
};

const markOf = (color: string, dashed: boolean): CSSProperties =>
  dashed
    ? { width: 16, flex: "none", borderTop: `2px dashed ${color}` }
    : {
        width: 10,
        height: 10,
        flex: "none",
        borderRadius: "var(--theme-radius-mark)",
        background: color,
      };

/** The series' names beside their colors. */
export function Legend({
  items,
}: {
  readonly items: readonly Pick<Series, "label" | "color" | "dashed">[];
}): ReactNode {
  return (
    <ul style={LEGEND}>
      {items.map(({ label, color, dashed = false }) => (
        <li key={label} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span aria-hidden="true" style={markOf(color, dashed)} />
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
      <div
        style={{
          ...NUMBERS,
          fontSize: "var(--theme-size-display)",
          fontWeight: 700,
          lineHeight: 1.15,
        }}
      >
        {props.value}
      </div>
      {change === undefined ? null : (
        <div
          style={{
            ...NUMBERS,
            marginTop: 4,
            fontSize: "var(--theme-size-caption)",
            color: "var(--theme-text-3)",
          }}
        >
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

const NO_DATA = "No data matches these filters.";
const TRY = "Try a longer date range, or clear a filter.";

interface EmptyStateProps {
  /** Why there is nothing, when it isn't the filters. */
  readonly title?: ReactNode;
  readonly children?: ReactNode;
}

/** What to show when there is nothing to draw. */
export function EmptyState({
  title = NO_DATA,
  children = title === NO_DATA ? TRY : undefined,
}: EmptyStateProps): ReactNode {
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
      {title === NO_DATA ? <NothingFound /> : null}
      <p
        style={{
          margin: 0,
          fontSize: "var(--theme-size-label)",
          fontWeight: 500,
          color: "var(--theme-text-2)",
        }}
      >
        {title}
      </p>
      {children === undefined ? null : (
        <div style={{ fontSize: "var(--theme-size-caption)", color: "var(--theme-text-3)" }}>
          {children}
        </div>
      )}
    </div>
  );
}

/** Lucide's search-x, which Dipper's own empty cards show. */
function NothingFound(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--theme-text-3)"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flex: "none", marginBottom: 4 }}
    >
      <path d="m13.5 8.5-5 5m0-5 5 5M21 21l-4.3-4.3" />
      <circle cx={11} cy={11} r={8} />
    </svg>
  );
}
