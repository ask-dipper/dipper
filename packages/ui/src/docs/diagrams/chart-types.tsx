// Visual chart chooser for charts.md: 8 governed visualizations using Dipper's chart palette.
import type { ReactNode } from "react";

interface ChartTile {
  readonly name: string;
  readonly hint: string;
  readonly glyph: ReactNode;
}

const TILES: readonly ChartTile[] = [
  {
    name: "KPI",
    hint: "One headline figure",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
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
        <path
          d="M 10 49 L 32 44 L 54 46 L 78 36 L 108 32"
          fill="none"
          stroke="var(--theme-series-1)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    name: "Line",
    hint: "Change over time",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
        <line x1="10" y1="52" x2="110" y2="52" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <line x1="10" y1="33" x2="110" y2="33" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <line x1="10" y1="14" x2="110" y2="14" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <path
          d="M 12 44 L 36 38 L 60 40 L 84 24 L 108 16"
          fill="none"
          stroke="var(--theme-series-1)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 12 48 L 36 45 L 60 35 L 84 37 L 108 31"
          fill="none"
          stroke="var(--theme-series-2)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    name: "Bar",
    hint: "Compare categories",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
        <line x1="10" y1="54" x2="110" y2="54" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <rect x="16" y="14" width="16" height="40" rx="3" fill="var(--theme-series-1)" />
        <rect x="40" y="24" width="16" height="30" rx="3" fill="var(--theme-series-1)" />
        <rect x="64" y="34" width="16" height="20" rx="3" fill="var(--theme-series-1)" />
        <rect x="88" y="42" width="16" height="12" rx="3" fill="var(--theme-series-1)" />
      </svg>
    ),
  },
  {
    name: "Stacked bar",
    hint: "Parts of a total",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
        <line x1="10" y1="54" x2="110" y2="54" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <rect x="16" y="34" width="16" height="20" rx="2" fill="var(--theme-series-1)" />
        <rect x="16" y="22" width="16" height="11" rx="2" fill="var(--theme-series-2)" />
        <rect x="16" y="14" width="16" height="7" rx="2" fill="var(--theme-series-3)" />

        <rect x="40" y="30" width="16" height="24" rx="2" fill="var(--theme-series-1)" />
        <rect x="40" y="18" width="16" height="11" rx="2" fill="var(--theme-series-2)" />
        <rect x="40" y="10" width="16" height="7" rx="2" fill="var(--theme-series-3)" />

        <rect x="64" y="36" width="16" height="18" rx="2" fill="var(--theme-series-1)" />
        <rect x="64" y="25" width="16" height="10" rx="2" fill="var(--theme-series-2)" />
        <rect x="64" y="18" width="16" height="6" rx="2" fill="var(--theme-series-3)" />

        <rect x="88" y="28" width="16" height="26" rx="2" fill="var(--theme-series-1)" />
        <rect x="88" y="17" width="16" height="10" rx="2" fill="var(--theme-series-2)" />
        <rect x="88" y="9" width="16" height="7" rx="2" fill="var(--theme-series-3)" />
      </svg>
    ),
  },
  {
    name: "Combo",
    hint: "Two scales together",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
        <line x1="10" y1="54" x2="110" y2="54" stroke="var(--theme-chart-grid)" strokeWidth="1" />
        <rect
          x="16"
          y="30"
          width="14"
          height="24"
          rx="3"
          fill="var(--theme-series-1)"
          opacity="0.45"
        />
        <rect
          x="40"
          y="22"
          width="14"
          height="32"
          rx="3"
          fill="var(--theme-series-1)"
          opacity="0.45"
        />
        <rect
          x="64"
          y="28"
          width="14"
          height="26"
          rx="3"
          fill="var(--theme-series-1)"
          opacity="0.45"
        />
        <rect
          x="88"
          y="18"
          width="14"
          height="36"
          rx="3"
          fill="var(--theme-series-1)"
          opacity="0.45"
        />
        <path
          d="M 23 26 L 47 18 L 71 23 L 95 13"
          fill="none"
          stroke="var(--theme-series-2)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="23" cy="26" r="2.6" fill="var(--theme-series-2)" />
        <circle cx="47" cy="18" r="2.6" fill="var(--theme-series-2)" />
        <circle cx="71" cy="23" r="2.6" fill="var(--theme-series-2)" />
        <circle cx="95" cy="13" r="2.6" fill="var(--theme-series-2)" />
      </svg>
    ),
  },
  {
    name: "Scatter",
    hint: "Two numbers together",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
        <line x1="14" y1="54" x2="110" y2="54" stroke="var(--theme-chart-grid)" strokeWidth="1" />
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
        <circle cx="26" cy="46" r="3.5" fill="var(--theme-series-1)" />
        <circle cx="38" cy="39" r="3.5" fill="var(--theme-series-1)" />
        <circle cx="48" cy="44" r="3.5" fill="var(--theme-series-2)" />
        <circle cx="58" cy="33" r="3.5" fill="var(--theme-series-1)" />
        <circle cx="72" cy="29" r="3.5" fill="var(--theme-series-1)" />
        <circle cx="84" cy="20" r="3.5" fill="var(--theme-series-2)" />
        <circle cx="98" cy="18" r="3.5" fill="var(--theme-series-1)" />
      </svg>
    ),
  },
  {
    name: "Driver tree",
    hint: "Break down a metric",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
        <path
          d="M 46 32 C 58 32, 58 18, 70 18"
          fill="none"
          stroke="var(--theme-border-strong)"
          strokeWidth="1.5"
        />
        <path
          d="M 46 32 C 58 32, 58 46, 70 46"
          fill="none"
          stroke="var(--theme-border-strong)"
          strokeWidth="1.5"
        />
        <rect
          x="8"
          y="21"
          width="38"
          height="22"
          rx="5"
          fill="var(--theme-card)"
          stroke="var(--theme-series-1)"
          strokeWidth="1.4"
        />
        <rect x="14" y="28" width="22" height="3.5" rx="1.5" fill="var(--theme-series-1)" />
        <rect
          x="14"
          y="34"
          width="14"
          height="3"
          rx="1.5"
          fill="var(--theme-text-3)"
          opacity="0.4"
        />

        <rect
          x="70"
          y="7"
          width="42"
          height="22"
          rx="5"
          fill="var(--theme-card)"
          stroke="var(--theme-border)"
          strokeWidth="1.2"
        />
        <rect x="76" y="14" width="24" height="3.5" rx="1.5" fill="var(--theme-series-2)" />
        <rect
          x="76"
          y="20"
          width="16"
          height="3"
          rx="1.5"
          fill="var(--theme-text-3)"
          opacity="0.4"
        />

        <rect
          x="70"
          y="35"
          width="42"
          height="22"
          rx="5"
          fill="var(--theme-card)"
          stroke="var(--theme-border)"
          strokeWidth="1.2"
        />
        <rect x="76" y="42" width="20" height="3.5" rx="1.5" fill="var(--theme-series-3)" />
        <rect
          x="76"
          y="48"
          width="24"
          height="3"
          rx="1.5"
          fill="var(--theme-text-3)"
          opacity="0.4"
        />
      </svg>
    ),
  },
  {
    name: "Table",
    hint: "Exact rows & figures",
    glyph: (
      <svg viewBox="0 0 120 64" aria-hidden="true">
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
        <line x1="10" y1="22" x2="110" y2="22" stroke="var(--theme-border)" strokeWidth="1" />
        <line x1="10" y1="33" x2="110" y2="33" stroke="var(--theme-border-faint)" strokeWidth="1" />
        <line x1="10" y1="44" x2="110" y2="44" stroke="var(--theme-border-faint)" strokeWidth="1" />
        <rect
          x="16"
          y="26"
          width="36"
          height="3.5"
          rx="1.5"
          fill="var(--theme-text-2)"
          opacity="0.6"
        />
        <rect x="82" y="26" width="20" height="3.5" rx="1.5" fill="var(--theme-series-1)" />
        <rect
          x="16"
          y="37"
          width="30"
          height="3.5"
          rx="1.5"
          fill="var(--theme-text-2)"
          opacity="0.6"
        />
        <rect x="86" y="37" width="16" height="3.5" rx="1.5" fill="var(--theme-series-1)" />
        <rect
          x="16"
          y="48"
          width="40"
          height="3.5"
          rx="1.5"
          fill="var(--theme-text-2)"
          opacity="0.6"
        />
        <rect x="80" y="48" width="22" height="3.5" rx="1.5" fill="var(--theme-series-1)" />
      </svg>
    ),
  },
];

export function ChartTypesDiagram({ label }: { label: string }): ReactNode {
  return (
    <div className="diagram-grid" role="img" aria-label={label}>
      {TILES.map(({ name, hint, glyph }) => (
        <div className="diagram-tile" key={name}>
          <div className="diagram-glyph">{glyph}</div>
          <strong>{name}</strong>
          <span>{hint}</span>
        </div>
      ))}
    </div>
  );
}
