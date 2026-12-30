// Governed chart renderer for slide elements (line, bar, stacked_bar, area, scatter).
// Adapts its SVG plot area to the element's real canvas dimensions so wide or tall charts fill their card cleanly.
import { useState, type ReactNode } from "react";
import type { ChartElement } from "@dipper/core/browser";

export interface SlideDatasetTable {
  readonly columns: readonly string[];
  readonly rows: readonly Readonly<Record<string, string | number>>[];
}

interface SlideChartProps {
  readonly element: ChartElement;
  readonly data: SlideDatasetTable | undefined;
}

interface PlotBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  readonly innerW: number;
  readonly innerH: number;
}

const SERIES_VARS = [
  "var(--theme-series-1)",
  "var(--theme-series-2)",
  "var(--theme-series-3)",
  "var(--theme-series-4)",
  "var(--theme-series-5)",
  "var(--theme-series-6)",
];

function plotBoxFor(element: ChartElement): PlotBox {
  const hasHeader = element.title !== undefined || element.subtitle !== undefined;
  const width = Math.max(360, Math.round(element.at.w - 48));
  const height = Math.max(160, Math.round(element.at.h - (hasHeader ? 104 : 48)));
  const left = 72;
  const right = 24;
  const top = 16;
  const bottom = 38;
  return {
    left,
    right,
    top,
    bottom,
    width,
    height,
    innerW: Math.max(120, width - left - right),
    innerH: Math.max(80, height - top - bottom),
  };
}

function seriesColor(index: number): string {
  return SERIES_VARS[index % SERIES_VARS.length] ?? "var(--theme-series-1)";
}

function numericOf(value: string | number | undefined): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compactNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(0)}k`;
  }
  return String(Math.round(value * 10) / 10);
}

function maxValueOf(
  rows: readonly Readonly<Record<string, string | number>>[],
  keys: readonly string[],
  stacked: boolean,
): number {
  let max = 0;
  for (const row of rows) {
    if (stacked) {
      const sum = keys.reduce((total, key) => total + Math.max(0, numericOf(row[key])), 0);
      max = Math.max(max, sum);
    } else {
      for (const key of keys) {
        max = Math.max(max, numericOf(row[key]));
      }
    }
  }
  return max > 0 ? max * 1.12 : 1;
}

interface PlotProps {
  readonly plot: PlotBox;
  readonly rows: readonly Readonly<Record<string, string | number>>[];
  readonly xKey: string;
  readonly yKeys: readonly string[];
  readonly max: number;
  readonly hovered: number | null;
  readonly onHover: (index: number | null) => void;
}

function yFor(plot: PlotBox, value: number, max: number): number {
  return plot.top + plot.innerH - (value / max) * plot.innerH;
}

function BarSeries({
  plot,
  rows,
  yKeys,
  max,
  stacked,
  hovered,
  onHover,
}: PlotProps & { readonly stacked: boolean }): ReactNode {
  const step = plot.innerW / Math.max(1, rows.length);
  const groupWidth = Math.min(step * 0.62, 110);
  const barWidth = stacked ? groupWidth : groupWidth / Math.max(1, yKeys.length);

  return rows.map((row, rowIndex) => {
    const groupX = plot.left + rowIndex * step + (step - groupWidth) / 2;
    let runningY = plot.top + plot.innerH;
    return (
      <g
        key={String(rowIndex)}
        onMouseEnter={() => {
          onHover(rowIndex);
        }}
        onMouseLeave={() => {
          onHover(null);
        }}
      >
        {yKeys.map((key, seriesIndex) => {
          const val = Math.max(0, numericOf(row[key]));
          const h = (val / max) * plot.innerH;
          const y = stacked ? runningY - h : plot.top + plot.innerH - h;
          if (stacked) {
            runningY = y;
          }
          const x = stacked ? groupX : groupX + seriesIndex * barWidth;
          return (
            <rect
              key={key}
              x={x}
              y={y}
              width={Math.max(6, barWidth - (stacked ? 0 : 4))}
              height={Math.max(1, h)}
              rx={stacked ? 3 : 5}
              fill={seriesColor(seriesIndex)}
              opacity={hovered === null || hovered === rowIndex ? 1 : 0.45}
            />
          );
        })}
      </g>
    );
  });
}

function LineSeries({
  plot,
  rows,
  yKeys,
  max,
  area,
  hovered,
  onHover,
}: PlotProps & { readonly area: boolean }): ReactNode {
  const count = Math.max(1, rows.length - 1);
  const xAt = (index: number): number =>
    rows.length === 1 ? plot.left + plot.innerW / 2 : plot.left + (index / count) * plot.innerW;

  return (
    <>
      {yKeys.map((key, seriesIndex) => {
        const points = rows.map(
          (row, i) => `${String(xAt(i))},${String(yFor(plot, numericOf(row[key]), max))}`,
        );
        const color = seriesColor(seriesIndex);
        const baseline = plot.top + plot.innerH;
        const areaPath =
          rows.length > 1
            ? `M ${String(xAt(0))} ${String(baseline)} L ${points.join(" L ")} L ${String(xAt(rows.length - 1))} ${String(baseline)} Z`
            : "";
        return (
          <g key={key}>
            {area && areaPath !== "" ? <path d={areaPath} fill={color} opacity={0.14} /> : null}
            <polyline
              fill="none"
              stroke={color}
              strokeWidth={3.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={points.join(" ")}
            />
            {rows.map((row, i) => (
              <circle
                key={String(i)}
                cx={xAt(i)}
                cy={yFor(plot, numericOf(row[key]), max)}
                r={hovered === i ? 7 : 4.5}
                fill={color}
                onMouseEnter={() => {
                  onHover(i);
                }}
                onMouseLeave={() => {
                  onHover(null);
                }}
              />
            ))}
          </g>
        );
      })}
    </>
  );
}

function xTickPosition(plot: PlotBox, index: number, length: number, isBar: boolean): number {
  if (isBar) {
    const step = plot.innerW / Math.max(1, length);
    return plot.left + index * step + step / 2;
  }
  return length === 1
    ? plot.left + plot.innerW / 2
    : plot.left + (index / Math.max(1, length - 1)) * plot.innerW;
}

function GridAndAxes({
  plot,
  rows,
  xKey,
  max,
  isBar,
}: {
  readonly plot: PlotBox;
  readonly rows: readonly Readonly<Record<string, string | number>>[];
  readonly xKey: string;
  readonly max: number;
  readonly isBar: boolean;
}): ReactNode {
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelStride = rows.length > 8 ? Math.ceil(rows.length / 6) : 1;
  return (
    <>
      {ticks.map((fraction) => {
        const value = max * fraction;
        const y = yFor(plot, value, max);
        return (
          <g key={String(fraction)}>
            <line
              x1={plot.left}
              y1={y}
              x2={plot.width - plot.right}
              y2={y}
              stroke="var(--theme-border-faint)"
              strokeWidth={1}
            />
            <text
              x={plot.left - 12}
              y={y + 5}
              textAnchor="end"
              fill="var(--theme-text-3)"
              className="text-body"
            >
              {compactNumber(value)}
            </text>
          </g>
        );
      })}
      {rows.map((row, index) =>
        index % labelStride === 0 ? (
          <text
            key={String(index)}
            x={xTickPosition(plot, index, rows.length, isBar)}
            y={plot.height - 8}
            textAnchor="middle"
            fill="var(--theme-text-2)"
            className="text-body"
          >
            {String(row[xKey] ?? "")}
          </text>
        ) : null,
      )}
    </>
  );
}

function ChartHeader({ element }: { readonly element: ChartElement }): ReactNode {
  if (element.title === undefined && element.subtitle === undefined) {
    return null;
  }
  const showLegend = element.showLegend !== false && element.y.length > 1;
  return (
    <div className="mb-3 flex items-baseline justify-between gap-4">
      <div>
        {element.title !== undefined ? (
          <div className="text-title font-semibold text-foreground">{element.title}</div>
        ) : null}
        {element.subtitle !== undefined ? (
          <div className="text-label text-muted-foreground">{element.subtitle}</div>
        ) : null}
      </div>
      {showLegend ? (
        <div className="flex flex-wrap items-center gap-4">
          {element.y.map((key, index) => (
            <span key={key} className="inline-flex items-center gap-2 text-label text-fg-2">
              <span
                className="inline-block size-3 rounded-full"
                style={{ backgroundColor: seriesColor(index) }}
              />
              {key}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ChartTooltip({
  row,
  xKey,
  yKeys,
}: {
  readonly row: Readonly<Record<string, string | number>>;
  readonly xKey: string;
  readonly yKeys: readonly string[];
}): ReactNode {
  return (
    <div className="pointer-events-none absolute top-2 right-2 rounded-md border border-border bg-popover px-3.5 py-2.5 shadow-pop">
      <div className="text-label font-semibold text-foreground">{String(row[xKey] ?? "")}</div>
      {yKeys.map((key, index) => (
        <div key={key} className="flex items-center gap-2 text-label text-fg-2">
          <span
            className="inline-block size-2.5 rounded-full"
            style={{ backgroundColor: seriesColor(index) }}
          />
          <span>{key}:</span>
          <span className="font-medium text-foreground tabular-nums">
            {compactNumber(numericOf(row[key]))}
          </span>
        </div>
      ))}
    </div>
  );
}

function ChartBody({
  element,
  rows,
  xKey,
  max,
  hovered,
  onHover,
}: {
  readonly element: ChartElement;
  readonly rows: readonly Readonly<Record<string, string | number>>[];
  readonly xKey: string;
  readonly max: number;
  readonly hovered: number | null;
  readonly onHover: (index: number | null) => void;
}): ReactNode {
  const plot = plotBoxFor(element);
  const stacked = element.chartType === "stacked_bar";
  const isBar = element.chartType === "bar" || stacked;
  const activeRow = hovered === null ? undefined : rows[hovered];
  return (
    <div className="relative min-h-0 flex-1">
      <svg
        viewBox={`0 0 ${String(plot.width)} ${String(plot.height)}`}
        className="h-full w-full overflow-visible"
        role="img"
        aria-label={element.title ?? `${element.chartType} chart`}
      >
        <GridAndAxes plot={plot} rows={rows} xKey={xKey} max={max} isBar={isBar} />
        {isBar ? (
          <BarSeries
            plot={plot}
            rows={rows}
            xKey={xKey}
            yKeys={element.y}
            max={max}
            stacked={stacked}
            hovered={hovered}
            onHover={onHover}
          />
        ) : (
          <LineSeries
            plot={plot}
            rows={rows}
            xKey={xKey}
            yKeys={element.y}
            max={max}
            area={element.chartType === "area"}
            hovered={hovered}
            onHover={onHover}
          />
        )}
      </svg>
      {activeRow !== undefined ? (
        <ChartTooltip row={activeRow} xKey={xKey} yKeys={element.y} />
      ) : null}
    </div>
  );
}

export function SlideChart({ element, data }: SlideChartProps): ReactNode {
  const [hovered, setHovered] = useState<number | null>(null);
  const rows = data?.rows ?? [];
  const xKey = element.x ?? data?.columns[0] ?? "x";
  const max = maxValueOf(rows, element.y, element.chartType === "stacked_bar");

  return (
    <div className="relative flex h-full w-full flex-col rounded-card border border-border bg-card p-6">
      <ChartHeader element={element} />
      {rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-body text-muted-foreground">
          Dataset “{element.dataset}” has no rows yet.
        </div>
      ) : (
        <ChartBody
          element={element}
          rows={rows}
          xKey={xKey}
          max={max}
          hovered={hovered}
          onHover={setHovered}
        />
      )}
    </div>
  );
}
