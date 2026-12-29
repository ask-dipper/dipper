---
title: Custom component SDK
for: everyone
commands: [app.edit, app.component.get, app.component.list, app.component.share, dataset.run, theme.series.set]
---

# Custom component SDK

A custom component is a dashboard card drawn by React code. Dipper injects `@dipper/component-sdk` and `@dipper/kit` at bundle time—neither is on npm or needs an install.

## What the component receives

The entry file's default export is a React component receiving `ComponentProps<Options>`:

```ts
type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
type Column = {
  name: string; // the key in each row
  title: string; // "Sales Net revenue"
  shortTitle?: string; // "Net revenue"
  type: "number" | "string" | "time" | "boolean" | "geo";
  format?: string;
  better?: "higher" | "lower";
};
type Dates = {
  match: "in" | "not_in" | "null" | "not_null";
  periods: readonly { first: string | null; last: string | null }[]; // "2026-11-01"
};
type Dataset = {
  columns: readonly Column[];
  rows: readonly Row[];
  dates: Dates | null; // null for all dates
  truncated: boolean; // rows were left out
  comparison: { rows: readonly Row[]; dates: Dates; truncated: boolean } | null;
  asOf: string | null;
};
type NumberStyle = {
  style?: "number" | "currency" | "percent";
  decimals?: number;
  compact?: boolean; // $1.2M
};
type Format = {
  (value: Cell | undefined, column?: Column, style?: NumberStyle): string; // a cell
  number: (value: number, style?: NumberStyle) => string; // one the code worked out
  tick: (value: number, column?: Column) => string; // on an axis
};
type Props = {
  data: Dataset | undefined; // the card's `dataset`
  datasets: Record<string, Dataset>; // those in `also`, by name
  inputs: Record<string, unknown>; // filters its datasets read, and those in `sets`
  defaults: Record<string, unknown>; // what each input starts as
  loading: boolean; // newer results are on their way
  options: Record<string, string | number | boolean | null>;
  size: { width: number; height: number }; // the card's body, in pixels
  format: Format;
  seriesColor: (value: string, dimension?: string) => string;
};
```

## Component SDK functions

Import these functions from `@dipper/component-sdk`.

```ts
function setInput(name: string, value: unknown): Promise<void>;
function offerDownload(
  offer: {
    name: string; // the file's name, without .csv
    columns: readonly (string | { name: string; title?: string })[];
    rows: readonly Record<string, Cell | undefined>[];
  } | null,
): void;
function holdReady(): () => void;
```

- **`setInput`** changes a filter for the whole app. The card must list the input in `sets`. It works only right after a click, drag, or key press in the card, never on load. Send text, a number, a list for multi-select, or `null` to clear. Dates use `{ operator: "on", date: "2026-11-05" }` or `{ operator: "between", start: "2026-11-01", end: "2026-11-30" }`. For missing values, disable the click or send `{ op: "notSet", args: [] }` (refused by SQL filters).
- **`offerDownload`** adds "Export what's shown" to the card's menu for derived rows (up to 10,000 rows; cells must be string, number, boolean, or null). Call it in an effect, or with `null` to remove it.
- **`holdReady`** makes exports wait up to 20 seconds until you call its returned release function. Use only for animations or work that starts after a pause.

## Components and helpers

Import these components and helpers from `@dipper/kit`.

```ts
type Series = { key: string; label: string; color: string; dashed?: boolean };
type ChartProps = {
  rows: readonly Row[];
  x: string; // the key of the row's name or date
  series: readonly Series[]; // key: a number column's key
  width: number;
  height: number;
  formatX?: (value: Cell) => string;
  formatY?: (value: number) => string;
  formatTick?: (value: number) => string; // formatY, shortened, when left out
};
type TooltipRow = { label: ReactNode; value: ReactNode; color?: string };
type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  center?: number; // where the fill starts
  valueText?: string; // "+5%"
  onChange: (value: number) => void;
};
function LineChart(props: ChartProps): ReactNode; // with axes, a tooltip, and a legend for several series
function BarChart(props: ChartProps): ReactNode;
function Legend(props: { items: readonly { label: string; color: string; dashed?: boolean }[] }): ReactNode;
// x and y are pixels from the corner of the nearest `relative` parent.
function Tooltip(props: { x: number; y: number; title?: ReactNode; rows?: readonly TooltipRow[]; children?: ReactNode }): ReactNode;
function ChangeNumber(props: {
  value: ReactNode; // the number as it reads
  current?: number | null;
  previous?: number | null;
  better?: "higher" | "lower" | "neutral"; // which way is good
  note?: ReactNode; // "vs last year"
}): ReactNode;
function EmptyState(props: { title?: ReactNode; children?: ReactNode }): ReactNode;
function Slider(props: SliderProps): ReactNode;
function textOn(fill: string): string; // a readable text color on that fill
function resolveColor(color: string): string; // a CSS variable as a canvas can read it
function useDarkMode(): boolean;
```

## Examples

Interactive bar share card with `setInput`, `offerDownload`, `seriesColor` (matching `theme.series.set`), and `options`:

```tsx
import { useEffect, useState } from "react";
import { offerDownload, setInput, type ComponentProps, type Row } from "@dipper/component-sdk";
import { EmptyState } from "@dipper/kit";

type Options = { target: number; note: string | null };
const CHANNEL = "sales.sales_channel";
const REVENUE = "sales.net_revenue";

export default function ChannelBars(props: ComponentProps<Options>) {
  const { data, inputs, options, format, seriesColor } = props;
  const [problem, setProblem] = useState("");
  const rows = data?.rows ?? [];
  const revenue = data?.columns.find((column) => column.name === REVENUE);
  const total = rows.reduce((sum, row) => sum + Number(row[REVENUE] ?? 0), 0);
  const shareOf = (row: Row) => (total > 0 ? Number(row[REVENUE] ?? 0) / total : 0);

  useEffect(() => {
    offerDownload({
      name: "Channel share",
      columns: [
        { name: "channel", title: "Channel" },
        { name: "share", title: "Share" },
      ],
      rows: rows.map((row) => ({ channel: row[CHANNEL], share: shareOf(row) })),
    });
  }, [data]);

  const choose = async (value: string | null) => {
    try {
      await setInput("channel", value);
      setProblem("");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };

  if (rows.length === 0) return <EmptyState />;
  return (
    <div className="flex h-full flex-col justify-center-safe gap-3 text-body">
      {rows.map((row) => {
        const channel = row[CHANNEL];
        const name = typeof channel === "string" ? channel : undefined;
        const chosen = name !== undefined && inputs["channel"] === name;
        return (
          <button
            key={String(channel)}
            type="button"
            disabled={name === undefined}
            aria-pressed={chosen}
            className="grid grid-cols-[6rem_1fr_5rem] items-center gap-3 text-left"
            onClick={() => void choose(chosen ? null : (name ?? null))}
          >
            <span className={chosen ? "font-semibold" : "text-fg-2"}>{name ?? "–"}</span>
            <span
              className="h-3 rounded-chip"
              style={{
                width: `${Math.max(0, shareOf(row)) * 100}%`,
                background: seriesColor(name ?? "–", CHANNEL),
              }}
            />
            <span className="text-right tabular-nums">
              {format(row[REVENUE], revenue, { compact: true })}
            </span>
          </button>
        );
      })}
      <p className="text-caption text-fg-3">
        {problem || (options.note ?? `Target ${options.target}%`)}
      </p>
    </div>
  );
}
```

A daily trend card with period comparison using `LineChart` from `@dipper/kit`:

```tsx
import type { ComponentProps } from "@dipper/component-sdk";
import { EmptyState, LineChart } from "@dipper/kit";

const DAY = "sales.happened_at.day";
const REVENUE = "sales.net_revenue";

export default function RevenueByDay(props: ComponentProps) {
  const { data, size, format, seriesColor } = props;
  if (data === undefined || data.rows.length === 0) return <EmptyState />;
  const before = data.comparison?.rows;
  const rows = data.rows.map((row, i) => ({ ...row, before: before?.[i]?.[REVENUE] ?? null }));
  const day = data.columns.find((column) => column.name === DAY);
  const revenue = data.columns.find((column) => column.name === REVENUE);
  const now = { key: REVENUE, label: "Net revenue", color: seriesColor("Net revenue") };
  const then = { key: "before", label: "Before", color: "var(--theme-prior)", dashed: true };
  return (
    <LineChart
      rows={rows}
      x={DAY}
      series={before === undefined ? [now] : [now, then]}
      width={size.width}
      height={size.height}
      formatX={(value) => format(value, day)}
      formatY={(value) => format(value, revenue)}
    />
  );
}
```
