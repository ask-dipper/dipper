// Visual chart chooser for charts.md: 8 governed visualizations using Dipper's chart palette.
import type { ReactNode } from "react";

const SERIES_1 = "var(--theme-series-1)";
const SERIES_2 = "var(--theme-series-2)";
const SERIES_3 = "var(--theme-series-3)";

/** A horizontal line across the plot. */
function Rule({
  y,
  x = 10,
  stroke = "var(--theme-chart-grid)",
}: {
  y: number;
  x?: number;
  stroke?: string;
}) {
  return <line x1={x} y1={y} x2="110" y2={y} stroke={stroke} strokeWidth="1" />;
}

/** One series' bars, each an [x, y, height]. */
function Bars({
  bars,
  color = SERIES_1,
  width = 16,
  rx = 3,
  opacity,
}: {
  bars: readonly (readonly [number, number, number])[];
  color?: string;
  width?: number;
  rx?: number;
  opacity?: number;
}) {
  return bars.map(([x, y, height]) => (
    <rect
      key={x}
      x={x}
      y={y}
      width={width}
      height={height}
      rx={rx}
      fill={color}
      opacity={opacity}
    />
  ));
}

function Trend({
  d,
  color = SERIES_1,
  width = 2.2,
}: {
  d: string;
  color?: string;
  width?: number;
}) {
  return (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

/** One series' dots, each an [x, y]. */
function Dots({
  at,
  r,
  color,
}: {
  at: readonly (readonly [number, number])[];
  r: number;
  color: string;
}) {
  return at.map(([x, y]) => <circle key={x} cx={x} cy={y} r={r} fill={color} />);
}

/** A driver tree's box: its name as a bar in its color, and its number as a fainter one. */
function TreeBox({
  at: [x, y],
  width,
  color,
  bars: [name, value],
  picked = false,
}: {
  at: readonly [number, number];
  width: number;
  color: string;
  bars: readonly [number, number];
  picked?: boolean;
}) {
  return (
    <>
      <rect
        x={x}
        y={y}
        width={width}
        height="22"
        rx="5"
        fill="var(--theme-card)"
        stroke={picked ? color : "var(--theme-border)"}
        strokeWidth={picked ? "1.4" : "1.2"}
      />
      <rect x={x + 6} y={y + 7} width={name} height="3.5" rx="1.5" fill={color} />
      <rect
        x={x + 6}
        y={y + 13}
        width={value}
        height="3"
        rx="1.5"
        fill="var(--theme-text-3)"
        opacity="0.4"
      />
    </>
  );
}

/** A table row: a label on the left, and a number that ends at the right edge. */
function TableRow({ y, label, value }: { y: number; label: number; value: number }) {
  return (
    <>
      <rect
        x="16"
        y={y}
        width={label}
        height="3.5"
        rx="1.5"
        fill="var(--theme-text-2)"
        opacity="0.6"
      />
      <rect x={102 - value} y={y} width={value} height="3.5" rx="1.5" fill={SERIES_1} />
    </>
  );
}

interface ChartTile {
  readonly name: string;
  readonly hint: string;
  /** What the tile's 120 by 64 svg draws. */
  readonly glyph: ReactNode;
}

const TILES: readonly ChartTile[] = [
  {
    name: "KPI",
    hint: "One headline figure",
    glyph: (
      <>
        <text x="10" y="24" className="svg-kpi">
          $48.2k
        </text>
        <rect x="76" y="11" width="34" height="16" rx="5" fill="var(--theme-good-bg)" />
        <text x="93" y="22" textAnchor="middle" className="svg-kpi-delta">
          +12%
        </text>
        <path
          d="M 10 52 L 32 49 L 54 51 L 78 44 L 108 46"
          fill="none"
          stroke="var(--theme-prior)"
          strokeWidth="1.5"
          strokeDasharray="3 3"
        />
        <Trend d="M 10 49 L 32 44 L 54 46 L 78 36 L 108 32" />
      </>
    ),
  },
  {
    name: "Line",
    hint: "Change over time",
    glyph: (
      <>
        <Rule y={52} />
        <Rule y={33} />
        <Rule y={14} />
        <Trend d="M 12 44 L 36 38 L 60 40 L 84 24 L 108 16" />
        <Trend d="M 12 48 L 36 45 L 60 35 L 84 37 L 108 31" color={SERIES_2} width={2} />
      </>
    ),
  },
  {
    name: "Bar",
    hint: "Compare categories",
    glyph: (
      <>
        <Rule y={54} />
        <Bars
          bars={[
            [16, 14, 40],
            [40, 24, 30],
            [64, 34, 20],
            [88, 42, 12],
          ]}
        />
      </>
    ),
  },
  {
    name: "Stacked bar",
    hint: "Parts of a total",
    glyph: (
      <>
        <Rule y={54} />
        <Bars
          rx={2}
          bars={[
            [16, 34, 20],
            [40, 30, 24],
            [64, 36, 18],
            [88, 28, 26],
          ]}
        />
        <Bars
          rx={2}
          color={SERIES_2}
          bars={[
            [16, 22, 11],
            [40, 18, 11],
            [64, 25, 10],
            [88, 17, 10],
          ]}
        />
        <Bars
          rx={2}
          color={SERIES_3}
          bars={[
            [16, 14, 7],
            [40, 10, 7],
            [64, 18, 6],
            [88, 9, 7],
          ]}
        />
      </>
    ),
  },
  {
    name: "Combo",
    hint: "Two scales together",
    glyph: (
      <>
        <Rule y={54} />
        <Bars
          width={14}
          opacity={0.45}
          bars={[
            [16, 30, 24],
            [40, 22, 32],
            [64, 28, 26],
            [88, 18, 36],
          ]}
        />
        <Trend d="M 23 26 L 47 18 L 71 23 L 95 13" color={SERIES_2} />
        <Dots
          r={2.6}
          color={SERIES_2}
          at={[
            [23, 26],
            [47, 18],
            [71, 23],
            [95, 13],
          ]}
        />
      </>
    ),
  },
  {
    name: "Scatter",
    hint: "Two numbers together",
    glyph: (
      <>
        <Rule x={14} y={54} />
        <line x1="14" y1="10" x2="14" y2="54" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <line
          x1="20"
          y1="48"
          x2="104"
          y2="14"
          stroke="var(--theme-prior)"
          strokeWidth="1.4"
          strokeDasharray="3 3"
        />
        <Dots
          r={3.5}
          color={SERIES_1}
          at={[
            [26, 46],
            [38, 39],
            [58, 33],
            [72, 29],
            [98, 18],
          ]}
        />
        <Dots
          r={3.5}
          color={SERIES_2}
          at={[
            [48, 44],
            [84, 20],
          ]}
        />
      </>
    ),
  },
  {
    name: "Driver tree",
    hint: "Break down a metric",
    glyph: (
      <>
        <path
          d="M 46 32 C 58 32, 58 18, 70 18 M 46 32 C 58 32, 58 46, 70 46"
          fill="none"
          stroke="var(--theme-border-strong)"
          strokeWidth="1.5"
        />
        <TreeBox at={[8, 21]} width={38} color={SERIES_1} bars={[22, 14]} picked />
        <TreeBox at={[70, 7]} width={42} color={SERIES_2} bars={[24, 16]} />
        <TreeBox at={[70, 35]} width={42} color={SERIES_3} bars={[20, 24]} />
      </>
    ),
  },
  {
    name: "Table",
    hint: "Exact rows & figures",
    glyph: (
      <>
        <rect
          x="10"
          y="10"
          width="100"
          height="44"
          rx="6"
          fill="var(--theme-card)"
          stroke="var(--theme-border)"
          strokeWidth="1.1"
        />
        <rect x="10" y="10" width="100" height="12" rx="6" fill="var(--theme-sunken)" />
        <Rule y={22} stroke="var(--theme-border)" />
        <Rule y={33} stroke="var(--theme-border-faint)" />
        <Rule y={44} stroke="var(--theme-border-faint)" />
        <TableRow y={26} label={36} value={20} />
        <TableRow y={37} label={30} value={16} />
        <TableRow y={48} label={40} value={22} />
      </>
    ),
  },
];

export function ChartTypesDiagram({ label }: { label: string }): ReactNode {
  return (
    <div className="diagram-grid" role="img" aria-label={label}>
      {TILES.map(({ name, hint, glyph }) => (
        <div className="diagram-tile" key={name}>
          <div className="diagram-glyph">
            <svg viewBox="0 0 120 64" aria-hidden="true">
              {glyph}
            </svg>
          </div>
          <strong>{name}</strong>
          <span>{hint}</span>
        </div>
      ))}
    </div>
  );
}
