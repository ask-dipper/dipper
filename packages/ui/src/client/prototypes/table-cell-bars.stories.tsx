// Prototype exploring visual variants for inline bars in data table cells, including
// positive/negative diverging scales, skewed ranges, tiny non-zero values, zeros, and nulls.
// Does not change the shipped DataTable component.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../vendor/shadcn/table.tsx";

type VariantId = "current" | "ribbon" | "split" | "wash-cap" | "full-bleed";
type ColoringMode = "spec" | "semantic";
type WidthMode = "normal" | "tight";
type DatasetId = "warehouse" | "diverging";

interface VariantInfo {
  readonly id: VariantId;
  readonly label: string;
  readonly summary: string;
  readonly tradeoff: string;
}

const VARIANTS: readonly VariantInfo[] = [
  {
    id: "current",
    label: "Current",
    summary: "35% tint pill-like bar directly behind right-aligned text, no zero axis.",
    tradeoff:
      "Text collides with bar edges on high values; large corner radius distorts small bars; adjacent bar columns sit close together.",
  },
  {
    id: "ribbon",
    label: "A. Bottom ribbon",
    summary: "Number sits cleanly above a crisp 4px bar pinned to the bottom of the cell.",
    tradeoff:
      "Zero text collision and stays narrow like plain numbers; thinner visual weight than a full bar.",
  },
  {
    id: "split",
    label: "B. Split lane",
    summary: "Dedicated horizontal bar track on the left, fixed right-aligned number on the right.",
    tradeoff:
      "Highest scannability for lengths and zero alignment; needs more horizontal room in wide tables.",
  },
  {
    id: "wash-cap",
    label: "C. Soft wash + cap",
    summary: "Subtle 16% wash behind the number with a solid 2px tip cap and crisp zero hairline.",
    tradeoff:
      "Compact width and tiny values stay visible via the 2px cap; bar still passes behind large values.",
  },
  {
    id: "full-bleed",
    label: "D. Cell fill + hairline",
    summary: "Spreadsheet-style cell-height 16% fill with flat zero edge and generous column gutter.",
    tradeoff:
      "Calm, scannable density across many rows; relies on column padding so adjacent bar columns do not merge.",
  },
];

type BarColor = "series" | "good" | "bad";

const COLOR_VAR: Readonly<Record<BarColor, string>> = {
  series: "var(--chart-1)",
  good: "var(--theme-good)",
  bad: "var(--theme-bad)",
};

const mix = (color: BarColor, percent: number): string =>
  `color-mix(in oklab, ${COLOR_VAR[color]} ${String(percent)}%, transparent)`;

interface ColumnSpec {
  readonly key: string;
  readonly label: string;
  readonly align?: "left" | "right";
  readonly bar?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly better?: "higher" | "lower";
  readonly format: (value: number | null) => string;
}

interface DataRow {
  readonly id: string;
  readonly label: string;
  readonly values: Readonly<Record<string, number | null>>;
}

const fmtInt = (v: number | null): string =>
  v === null ? "—" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(v);

const fmtPct = (v: number | null): string => (v === null ? "—" : `${(v * 100).toFixed(1)}%`);

const fmtSignedCurrency = (v: number | null): string => {
  if (v === null) {
    return "—";
  }
  if (v === 0) {
    return "$0";
  }
  const abs = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Math.abs(v));
  return v > 0 ? `+${abs}` : `−${abs}`;
};

const fmtSignedPct = (v: number | null): string => {
  if (v === null) {
    return "—";
  }
  if (v === 0) {
    return "0.0%";
  }
  const pct = (Math.abs(v) * 100).toFixed(1);
  return v > 0 ? `+${pct}%` : `−${pct}%`;
};

const fmtSignedPp = (v: number | null): string => {
  if (v === null) {
    return "—";
  }
  if (v === 0) {
    return "0.0 pp";
  }
  const pp = Math.abs(v).toFixed(1);
  return v > 0 ? `+${pp} pp` : `−${pp} pp`;
};

const WAREHOUSE_COLUMNS: readonly ColumnSpec[] = [
  { key: "ordered", label: "Units ordered", format: fmtInt },
  { key: "shipped", label: "Units shipped", format: fmtInt },
  {
    key: "pct_shipped",
    label: "% of shippable units shipped",
    bar: true,
    min: 0,
    max: 1,
    format: fmtPct,
  },
  { key: "pending", label: "Pending units", bar: true, format: fmtInt },
  { key: "backordered", label: "Backordered units", format: fmtInt },
  { key: "cancelled", label: "Cancelled units", format: fmtInt },
];

const WAREHOUSE_ROWS: readonly DataRow[] = [
  {
    id: "idaho",
    label: "Idaho",
    values: {
      ordered: 85715,
      shipped: 59228,
      pct_shipped: 0.702,
      pending: 25189,
      backordered: 330,
      cancelled: 969,
    },
  },
  {
    id: "pa",
    label: "Pennsylvania",
    values: {
      ordered: 83835,
      shipped: 70244,
      pct_shipped: 0.881,
      pending: 9490,
      backordered: 19,
      cancelled: 4082,
    },
  },
  {
    id: "tx",
    label: "Texas",
    values: {
      ordered: 43871,
      shipped: 40477,
      pct_shipped: 0.942,
      pending: 2490,
      backordered: 26,
      cancelled: 880,
    },
  },
  {
    id: "fh",
    label: "Fairless Hills",
    values: {
      ordered: 19789,
      shipped: 16059,
      pct_shipped: 0.881,
      pending: 2172,
      backordered: 264,
      cancelled: 1294,
    },
  },
  {
    id: "nautical",
    label: "Nautical",
    values: {
      ordered: 17487,
      shipped: 16758,
      pct_shipped: 0.958,
      pending: 731,
      backordered: 0,
      cancelled: 0,
    },
  },
  {
    id: "toronto",
    label: "Toronto",
    values: {
      ordered: 2229,
      shipped: 2191,
      pct_shipped: 0.983,
      pending: 38,
      backordered: 0,
      cancelled: 0,
    },
  },
  {
    id: "reno",
    label: "Reno (zero pending)",
    values: {
      ordered: 1410,
      shipped: 1410,
      pct_shipped: 1.0,
      pending: 0,
      backordered: 0,
      cancelled: 0,
    },
  },
];

const DIVERGING_COLUMNS: readonly ColumnSpec[] = [
  {
    key: "variance",
    label: "Net variance ($)",
    bar: true,
    format: fmtSignedCurrency,
  },
  {
    key: "wow",
    label: "WoW growth (skewed)",
    bar: true,
    format: fmtSignedPct,
  },
  {
    key: "returns",
    label: "Return rate Δ (lower better)",
    bar: true,
    better: "lower",
    format: fmtSignedPp,
  },
  {
    key: "discounts",
    label: "Discount impact (all ≤ 0)",
    bar: true,
    format: fmtSignedCurrency,
  },
];

const DIVERGING_ROWS: readonly DataRow[] = [
  {
    id: "north",
    label: "Northeast",
    values: { variance: 42800, wow: 1.42, returns: -4.8, discounts: -18400 },
  },
  {
    id: "west",
    label: "West Coast",
    values: { variance: 14600, wow: 0.245, returns: -1.4, discounts: -9250 },
  },
  {
    id: "midwest",
    label: "Midwest",
    values: { variance: 420, wow: 0.006, returns: 0.2, discounts: -410 },
  },
  {
    id: "plains",
    label: "Great Plains",
    values: { variance: 0, wow: 0, returns: 0, discounts: 0 },
  },
  {
    id: "south",
    label: "Southeast",
    values: { variance: -2150, wow: -0.032, returns: 2.1, discounts: -6120 },
  },
  {
    id: "sw",
    label: "Southwest",
    values: { variance: -39100, wow: -0.095, returns: 6.2, discounts: -12900 },
  },
  {
    id: "new",
    label: "New Market (null)",
    values: { variance: null, wow: null, returns: null, discounts: null },
  },
];

interface Scale {
  readonly low: number;
  readonly high: number;
  readonly zeroPct: number;
  readonly hasNegative: boolean;
  readonly hasPositive: boolean;
  readonly bounded: boolean;
}

function scaleFor(column: ColumnSpec, rows: readonly DataRow[]): Scale {
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    const value = row.values[column.key];
    if (typeof value === "number") {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  const low = Math.min(0, column.min ?? (min <= max ? min : 0));
  const high = Math.max(0, column.max ?? (min <= max ? max : 0));
  const span = high - low;
  const zeroPct = span > 0 ? ((0 - low) / span) * 100 : 0;
  return {
    low,
    high,
    zeroPct,
    hasNegative: low < 0,
    hasPositive: high > 0,
    bounded: column.min !== undefined && column.max !== undefined,
  };
}

interface BarLayout {
  readonly color: BarColor;
  readonly side: "positive" | "negative" | "zero";
  readonly zeroPct: number;
  readonly leftPct: number;
  readonly rightPct: number;
  readonly widthPct: number;
  readonly isDiverging: boolean;
  readonly showTrack: boolean;
}

function resolveColor(
  value: number,
  column: ColumnSpec,
  scale: Scale,
  coloring: ColoringMode,
): BarColor {
  const lowerIsBetter = column.better === "lower";
  if (coloring === "semantic" && scale.hasNegative) {
    if (value > 0) {
      return lowerIsBetter ? "bad" : "good";
    }
    return lowerIsBetter ? "good" : "bad";
  }
  // Dipper spec: positive uses series color (unless lower-is-better with negative present),
  // negative uses bad (or good when lower is better).
  if (value > 0) {
    return lowerIsBetter && scale.hasNegative ? "bad" : "series";
  }
  return lowerIsBetter ? "good" : "bad";
}

function layoutOf(
  value: number,
  column: ColumnSpec,
  scale: Scale,
  coloring: ColoringMode,
): BarLayout {
  const span = scale.high - scale.low;
  const clamped = Math.min(scale.high, Math.max(scale.low, value));
  const endPct = span > 0 ? ((clamped - scale.low) / span) * 100 : scale.zeroPct;
  const side = value > 0 ? "positive" : value < 0 ? "negative" : "zero";
  const widthPct = Math.abs(endPct - scale.zeroPct);
  return {
    color: resolveColor(value, column, scale, coloring),
    side,
    zeroPct: scale.zeroPct,
    leftPct: Math.min(scale.zeroPct, endPct),
    rightPct: 100 - Math.max(scale.zeroPct, endPct),
    widthPct,
    isDiverging: scale.hasNegative && scale.hasPositive,
    showTrack: scale.bounded || scale.hasNegative,
  };
}

/** Anchors the bar flush against zero so min-width: 2px never crosses to the wrong side. */
function anchoredStyle(layout: BarLayout): {
  left?: string;
  right?: string;
  width: string;
  minWidth?: string;
} {
  if (layout.side === "negative") {
    return {
      right: `${String(100 - layout.zeroPct)}%`,
      width: `${String(layout.widthPct)}%`,
      minWidth: "2px",
    };
  }
  return {
    left: `${String(layout.zeroPct)}%`,
    width: `${String(layout.widthPct)}%`,
    minWidth: "2px",
  };
}

function ZeroLine({ pct, tall = false }: { pct: number; tall?: boolean }): ReactNode {
  return (
    <span
      aria-hidden
      className={
        tall
          ? "pointer-events-none absolute inset-y-0 w-px bg-edge-strong"
          : "pointer-events-none absolute -inset-y-0.5 w-px bg-edge-strong"
      }
      style={{ left: `${String(pct)}%` }}
    />
  );
}

interface BarCellProps {
  readonly variant: VariantId;
  readonly value: number | null;
  readonly formatted: string;
  readonly column: ColumnSpec;
  readonly scale: Scale;
  readonly coloring: ColoringMode;
  readonly widthMode: WidthMode;
}

function BarCell({
  variant,
  value,
  formatted,
  column,
  scale,
  coloring,
  widthMode,
}: BarCellProps): ReactNode {
  const minWidthClass = widthMode === "tight" ? "min-w-24" : "min-w-36";
  const splitTrackWidth = widthMode === "tight" ? "min-w-14" : "min-w-24";

  if (value === null) {
    return (
      <TableCell className="px-3 py-2 text-right tabular-nums text-fg-3">{formatted}</TableCell>
    );
  }

  const layout = layoutOf(value, column, scale, coloring);
  const hasBar = layout.side !== "zero" && layout.widthPct > 0;
  const showZeroAxis = layout.isDiverging || (scale.hasNegative && !scale.hasPositive);
  const edgeRadius = layout.side === "negative" ? "rounded-l-[2px]" : "rounded-r-[2px]";

  if (variant === "current") {
    return (
      <TableCell className="px-2 py-2 text-right tabular-nums">
        <div className={`relative ${minWidthClass}`}>
          {hasBar ? (
            <span
              aria-hidden
              className="absolute inset-y-0 rounded-sm"
              style={{
                left: `${String(layout.leftPct)}%`,
                width: `${String(layout.widthPct)}%`,
                backgroundColor: mix(layout.color, 35),
              }}
            />
          ) : null}
          <span className="relative">{formatted}</span>
        </div>
      </TableCell>
    );
  }

  if (variant === "ribbon") {
    return (
      <TableCell className="px-3 py-1.5 text-right tabular-nums">
        <div className={`flex flex-col gap-1 ${minWidthClass}`}>
          <span className="leading-tight text-fg">{formatted}</span>
          <div className="relative h-1 w-full rounded-[2px] bg-sunken">
            {hasBar ? (
              <span
                aria-hidden
                className={`absolute inset-y-0 ${edgeRadius}`}
                style={{
                  ...anchoredStyle(layout),
                  backgroundColor: COLOR_VAR[layout.color],
                  opacity: 0.85,
                }}
              />
            ) : null}
            {showZeroAxis ? <ZeroLine pct={layout.zeroPct} /> : null}
          </div>
        </div>
      </TableCell>
    );
  }

  if (variant === "split") {
    return (
      <TableCell className="px-3 py-2 text-right tabular-nums">
        <div className="flex items-center gap-2.5">
          <div
            className={`relative h-2 flex-1 rounded-[2px] ${splitTrackWidth} ${
              layout.showTrack ? "bg-sunken" : "bg-sunken/60"
            }`}
          >
            {hasBar ? (
              <span
                aria-hidden
                className={`absolute inset-y-0 ${edgeRadius}`}
                style={{
                  ...anchoredStyle(layout),
                  backgroundColor: COLOR_VAR[layout.color],
                  opacity: 0.82,
                }}
              />
            ) : null}
            {showZeroAxis ? <ZeroLine pct={layout.zeroPct} /> : null}
          </div>
          <span className="w-[7.5ch] shrink-0 text-right text-fg">{formatted}</span>
        </div>
      </TableCell>
    );
  }

  if (variant === "wash-cap") {
    const capSide = layout.side === "negative" ? "border-l-2" : "border-r-2";
    return (
      <TableCell className="px-3 py-1.5 text-right tabular-nums">
        <div className={`relative px-1.5 py-0.5 ${minWidthClass}`}>
          {hasBar ? (
            <span
              aria-hidden
              className={`absolute inset-y-0 ${edgeRadius} ${capSide}`}
              style={{
                ...anchoredStyle(layout),
                backgroundColor: mix(layout.color, 16),
                borderColor: mix(layout.color, 72),
              }}
            />
          ) : null}
          {showZeroAxis ? <ZeroLine pct={layout.zeroPct} tall /> : null}
          <span className="relative text-fg">{formatted}</span>
        </div>
      </TableCell>
    );
  }

  // variant === "full-bleed"
  return (
    <TableCell className="px-3 py-0 text-right tabular-nums">
      <div className={`relative flex h-9 items-center justify-end px-1.5 ${minWidthClass}`}>
        {hasBar ? (
          <span
            aria-hidden
            className={`absolute inset-y-1 ${edgeRadius}`}
            style={{
              ...anchoredStyle(layout),
              backgroundColor: mix(layout.color, 18),
            }}
          />
        ) : null}
        {showZeroAxis ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-1 w-px bg-edge-strong"
            style={{ left: `${String(layout.zeroPct)}%` }}
          />
        ) : null}
        <span className="relative text-fg">{formatted}</span>
      </div>
    </TableCell>
  );
}

interface SampleTableProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly columns: readonly ColumnSpec[];
  readonly rows: readonly DataRow[];
  readonly variant: VariantId;
  readonly coloring: ColoringMode;
  readonly widthMode: WidthMode;
  readonly firstColumnLabel: string;
}

function SampleTable({
  title,
  subtitle,
  columns,
  rows,
  variant,
  coloring,
  widthMode,
  firstColumnLabel,
}: SampleTableProps): ReactNode {
  const scales = new Map(
    columns.filter((c) => c.bar === true).map((c) => [c.key, scaleFor(c, rows)]),
  );
  return (
    <section className="rounded-card border border-edge bg-card p-5 text-fg shadow-card">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-fg">{title}</h3>
          {subtitle !== undefined && subtitle !== "" ? (
            <p className="text-xs text-fg-2">{subtitle}</p>
          ) : null}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full caption-bottom text-sm">
          <TableHeader>
            <TableRow className="border-edge hover:bg-transparent">
              <TableHead className="px-3 text-left text-xs font-medium text-fg-2">
                {firstColumnLabel}
              </TableHead>
              {columns.map((column) => (
                <TableHead
                  key={column.key}
                  className="px-3 text-right text-xs font-medium text-fg-2"
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className="border-edge-faint hover:bg-hover/60">
                <TableCell className="px-3 py-2 font-normal text-fg">{row.label}</TableCell>
                {columns.map((column) => {
                  const value = row.values[column.key] ?? null;
                  const formatted = column.format(value);
                  const scale = scales.get(column.key);
                  if (column.bar === true && scale !== undefined) {
                    return (
                      <BarCell
                        key={column.key}
                        variant={variant}
                        value={value}
                        formatted={formatted}
                        column={column}
                        scale={scale}
                        coloring={coloring}
                        widthMode={widthMode}
                      />
                    );
                  }
                  return (
                    <TableCell
                      key={column.key}
                      className="px-3 py-2 text-right tabular-nums text-fg"
                    >
                      {formatted}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </table>
      </div>
    </section>
  );
}

function PillGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { readonly id: T; readonly label: string }[];
  value: T;
  onChange: (next: T) => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs font-medium text-fg-3">{label}</span>
      <div className="inline-flex flex-wrap rounded-control border border-edge bg-sunken p-0.5">
        {options.map((option) => {
          const active = option.id === value;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => {
                onChange(option.id);
              }}
              className={`rounded-[10px] px-2.5 py-1 text-xs font-medium transition-colors ${
                active ? "bg-card text-fg" : "text-fg-2 hover:text-fg"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function InteractiveExplorerView({
  initialVariant = "ribbon",
  initialDataset = "warehouse",
}: {
  initialVariant?: VariantId;
  initialDataset?: DatasetId;
}): ReactNode {
  const [variant, setVariant] = useState<VariantId>(initialVariant);
  const [dataset, setDataset] = useState<DatasetId>(initialDataset);
  const [coloring, setColoring] = useState<ColoringMode>("spec");
  const [widthMode, setWidthMode] = useState<WidthMode>("normal");

  const activeInfo = VARIANTS.find((v) => v.id === variant) ?? VARIANTS[0];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-edge bg-card p-4 shadow-card">
        <PillGroup
          label="Variant"
          options={VARIANTS.map((v) => ({ id: v.id, label: v.label }))}
          value={variant}
          onChange={setVariant}
        />
        <div className="flex flex-wrap items-center gap-3">
          <PillGroup
            label="Dataset"
            options={[
              { id: "warehouse", label: "Warehouse scorecard" },
              { id: "diverging", label: "Positive & negative" },
            ]}
            value={dataset}
            onChange={setDataset}
          />
          <PillGroup
            label="Width"
            options={[
              { id: "normal", label: "Normal" },
              { id: "tight", label: "Tight" },
            ]}
            value={widthMode}
            onChange={setWidthMode}
          />
          <PillGroup
            label="Sign colors"
            options={[
              { id: "spec", label: "Blue / Red" },
              { id: "semantic", label: "Green / Red" },
            ]}
            value={coloring}
            onChange={setColoring}
          />
        </div>
        {activeInfo ? (
          <p className="w-full border-t border-edge-faint pt-2.5 text-xs text-fg-2">
            <strong className="font-medium text-fg">{activeInfo.label}:</strong>{" "}
            {activeInfo.summary} <span className="text-fg-3">Trade-off: {activeInfo.tradeoff}</span>
          </p>
        ) : null}
      </div>

      {dataset === "warehouse" ? (
        <SampleTable
          title="Warehouse scorecard · largest pending volume first"
          subtitle="Two bar columns side by side: bounded 0–100% (crowded right edge) next to heavily skewed counts (25,189 down to 38 and 0)."
          firstColumnLabel="Warehouse"
          columns={WAREHOUSE_COLUMNS}
          rows={WAREHOUSE_ROWS}
          variant={variant}
          coloring={coloring}
          widthMode={widthMode}
        />
      ) : (
        <SampleTable
          title="Regional variance · positive, negative, zero, and null"
          subtitle="Symmetric variance, heavily skewed WoW %, inverted better-is-lower returns, and an all-negative discount column."
          firstColumnLabel="Region"
          columns={DIVERGING_COLUMNS}
          rows={DIVERGING_ROWS}
          variant={variant}
          coloring={coloring}
          widthMode={widthMode}
        />
      )}
    </div>
  );
}

function SideBySideView(): ReactNode {
  const [dataset, setDataset] = useState<DatasetId>("warehouse");
  const [coloring, setColoring] = useState<ColoringMode>("spec");
  const [widthMode, setWidthMode] = useState<WidthMode>("normal");

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-edge bg-card p-4 shadow-card">
        <PillGroup
          label="Dataset"
          options={[
            { id: "warehouse", label: "Warehouse scorecard" },
            { id: "diverging", label: "Positive & negative" },
          ]}
          value={dataset}
          onChange={setDataset}
        />
        <div className="flex flex-wrap items-center gap-3">
          <PillGroup
            label="Width"
            options={[
              { id: "normal", label: "Normal" },
              { id: "tight", label: "Tight" },
            ]}
            value={widthMode}
            onChange={setWidthMode}
          />
          <PillGroup
            label="Sign colors"
            options={[
              { id: "spec", label: "Blue / Red" },
              { id: "semantic", label: "Green / Red" },
            ]}
            value={coloring}
            onChange={setColoring}
          />
        </div>
      </div>

      {VARIANTS.map((info) => (
        <SampleTable
          key={info.id}
          title={info.label}
          subtitle={`${info.summary} ${info.tradeoff}`}
          firstColumnLabel={dataset === "warehouse" ? "Warehouse" : "Region"}
          columns={dataset === "warehouse" ? WAREHOUSE_COLUMNS : DIVERGING_COLUMNS}
          rows={dataset === "warehouse" ? WAREHOUSE_ROWS : DIVERGING_ROWS}
          variant={info.id}
          coloring={coloring}
          widthMode={widthMode}
        />
      ))}
    </div>
  );
}

interface EdgeCaseRow {
  readonly id: string;
  readonly caseName: string;
  readonly detail: string;
  readonly value: number | null;
  readonly column: ColumnSpec;
  readonly scale: Scale;
}

const SYMMETRIC_SCALE: Scale = {
  low: -100,
  high: 100,
  zeroPct: 50,
  hasNegative: true,
  hasPositive: true,
  bounded: false,
};

const SKEWED_POS_SCALE: Scale = {
  low: -10,
  high: 140,
  zeroPct: (10 / 150) * 100,
  hasNegative: true,
  hasPositive: true,
  bounded: false,
};

const BOUNDED_SCALE: Scale = {
  low: 0,
  high: 1,
  zeroPct: 0,
  hasNegative: false,
  hasPositive: true,
  bounded: true,
};

const ALL_NEG_SCALE: Scale = {
  low: -20000,
  high: 0,
  zeroPct: 100,
  hasNegative: true,
  hasPositive: false,
  bounded: false,
};

const EDGE_CASES: readonly EdgeCaseRow[] = [
  {
    id: "near-max",
    caseName: "Near 100% (bounded 0–1)",
    detail: "Bar runs all the way to the right edge behind the digits",
    value: 0.983,
    column: { key: "v", label: "", bar: true, min: 0, max: 1, format: fmtPct },
    scale: BOUNDED_SCALE,
  },
  {
    id: "clamped",
    caseName: "Exceeds fixed max (clamped)",
    detail: "118.4% in a 0–100% column clamps to 100%",
    value: 1.184,
    column: { key: "v", label: "", bar: true, min: 0, max: 1, format: fmtPct },
    scale: BOUNDED_SCALE,
  },
  {
    id: "tiny-pos",
    caseName: "Tiny non-zero positive",
    detail: "38 out of 25,189 (0.15%) — must stay visible vs 0",
    value: 38,
    column: { key: "v", label: "", bar: true, format: fmtInt },
    scale: {
      low: 0,
      high: 25189,
      zeroPct: 0,
      hasNegative: false,
      hasPositive: true,
      bounded: false,
    },
  },
  {
    id: "zero",
    caseName: "Exact zero (diverging)",
    detail: "No bar drawn; zero hairline stays anchored",
    value: 0,
    column: { key: "v", label: "", bar: true, format: fmtSignedCurrency },
    scale: SYMMETRIC_SCALE,
  },
  {
    id: "tiny-neg",
    caseName: "Tiny non-zero negative",
    detail: "−0.4% on a −100 to +100 scale — must grow left of zero, never right",
    value: -0.4,
    column: { key: "v", label: "", bar: true, format: fmtSignedPp },
    scale: SYMMETRIC_SCALE,
  },
  {
    id: "large-neg",
    caseName: "Large negative (diverging)",
    detail: "−$88 on a −$100 to +$100 scale",
    value: -88,
    column: { key: "v", label: "", bar: true, format: fmtSignedCurrency },
    scale: SYMMETRIC_SCALE,
  },
  {
    id: "skewed-neg",
    caseName: "Negative in skewed range",
    detail: "−8.5% when column spans −10% to +140% (zero near left)",
    value: -8.5,
    column: { key: "v", label: "", bar: true, format: (v) => (v === null ? "—" : `${v.toFixed(1)}%`) },
    scale: SKEWED_POS_SCALE,
  },
  {
    id: "lower-better-neg",
    caseName: "Negative when lower is better",
    detail: "−4.8 pp return rate drop (good/green)",
    value: -4.8,
    column: { key: "v", label: "", bar: true, better: "lower", format: fmtSignedPp },
    scale: {
      low: -6,
      high: 6,
      zeroPct: 50,
      hasNegative: true,
      hasPositive: true,
      bounded: false,
    },
  },
  {
    id: "lower-better-pos",
    caseName: "Positive when lower is better",
    detail: "+5.2 pp return rate spike (bad/red in semantic)",
    value: 5.2,
    column: { key: "v", label: "", bar: true, better: "lower", format: fmtSignedPp },
    scale: {
      low: -6,
      high: 6,
      zeroPct: 50,
      hasNegative: true,
      hasPositive: true,
      bounded: false,
    },
  },
  {
    id: "all-neg",
    caseName: "All-negative column",
    detail: "−$14,200 when zero sits on the right edge",
    value: -14200,
    column: { key: "v", label: "", bar: true, format: fmtSignedCurrency },
    scale: ALL_NEG_SCALE,
  },
  {
    id: "null",
    caseName: "Missing / null value",
    detail: "Renders muted dash without bar or track noise",
    value: null,
    column: { key: "v", label: "", bar: true, format: fmtSignedCurrency },
    scale: SYMMETRIC_SCALE,
  },
];

function EdgeCasesMatrixView(): ReactNode {
  const [coloring, setColoring] = useState<ColoringMode>("spec");
  const [widthMode, setWidthMode] = useState<WidthMode>("normal");

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-edge bg-card p-4 shadow-card">
        <div>
          <h2 className="text-sm font-semibold text-fg">Edge-case matrix</h2>
          <p className="text-xs text-fg-2">
            Every row isolates one tricky data condition across all five bar treatments at once.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <PillGroup
            label="Width"
            options={[
              { id: "normal", label: "Normal" },
              { id: "tight", label: "Tight" },
            ]}
            value={widthMode}
            onChange={setWidthMode}
          />
          <PillGroup
            label="Sign colors"
            options={[
              { id: "spec", label: "Blue / Red" },
              { id: "semantic", label: "Green / Red" },
            ]}
            value={coloring}
            onChange={setColoring}
          />
        </div>
      </div>

      <section className="overflow-x-auto rounded-card border border-edge bg-card p-5 text-fg shadow-card">
        <table className="w-full caption-bottom text-sm">
          <TableHeader>
            <TableRow className="border-edge hover:bg-transparent">
              <TableHead className="px-3 text-left text-xs font-medium text-fg-2">
                Edge case
              </TableHead>
              {VARIANTS.map((v) => (
                <TableHead key={v.id} className="px-3 text-right text-xs font-medium text-fg-2">
                  {v.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {EDGE_CASES.map((row) => (
              <TableRow key={row.id} className="border-edge-faint hover:bg-hover/60">
                <TableCell className="px-3 py-2">
                  <div className="font-medium text-fg">{row.caseName}</div>
                  <div className="text-xs text-fg-3">{row.detail}</div>
                </TableCell>
                {VARIANTS.map((v) => (
                  <BarCell
                    key={v.id}
                    variant={v.id}
                    value={row.value}
                    formatted={row.column.format(row.value)}
                    column={row.column}
                    scale={row.scale}
                    coloring={coloring}
                    widthMode={widthMode}
                  />
                ))}
              </TableRow>
            ))}
          </TableBody>
        </table>
      </section>
    </div>
  );
}

const meta = {
  title: "Prototypes/Table cell bars",
  component: InteractiveExplorerView,
} satisfies Meta<typeof InteractiveExplorerView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InteractiveExplorer: Story = {
  args: { initialVariant: "ribbon", initialDataset: "warehouse" },
};

export const PositiveAndNegative: Story = {
  args: { initialVariant: "split", initialDataset: "diverging" },
};

export const SideBySideComparison: Story = {
  render: () => <SideBySideView />,
};

export const EdgeCasesMatrix: Story = {
  render: () => <EdgeCasesMatrixView />,
};
