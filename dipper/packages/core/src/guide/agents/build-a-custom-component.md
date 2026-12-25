---
description: Write a dashboard card in code, with the app's data, filters, settings and downloads.
for: editors
commands: [app.edit, app.component.get, app.component.list, app.component.shared, app.component.share, app.component.unshare, app.draft.get, app.check, view.screenshot, app.publish]
---

A custom component is one card on a dashboard, drawn by React code that lives in that app,
or that everyone here shares. Dipper runs its datasets and hands the code the results, so filters, access and dates apply
as they do on every card. The card's title, menu, loading and error states are Dipper's.

Use one when no built-in type draws what the person wants. Try those first (`guide.get` with
name `choose-a-visualisation`), then a shared component: `app.component.list` says what each draws and
its options. Put one on a card with its name as `source`, such as `workspace.channel_bars`. When the whole screen needs code, or it must save records,
build a custom app (`build-a-custom-app`).

## Workflow

1. **Settle what it shows.** One question, the dataset that answers it, what a click does, and
   what an editor will want to change later.
2. **Get the data right first.** Reuse a dataset in the app, or add one with `dataset.add`
   that groups by exactly what you draw. Do sums and joins in the dataset, not in the code.
3. **Write it in one edit.** Send `component.code` with the files, then `component.add` with
   the card, in one `app.edit` call. The person's page shows the draft at once.
4. **Look at the picture that comes back.** Fix clipped labels, overlaps, empty space and
   unreadable colors. `check` covers the data and whether the code compiles, not the drawing.
   For another size or filter value, call `view.screenshot` with `draft: true`.
5. **Publish when asked.** Dipper compiles the code and draws it once more, and refuses a
   component that fails.

## The files

```json
{
  "app": "weekly-sales",
  "ops": [
    {
      "op": "component.code",
      "name": "channel-bars",
      "files": { "index.tsx": "…", "options.json": "…" }
    },
    {
      "op": "component.add",
      "component": {
        "id": "channel_bars",
        "type": "custom",
        "title": "Share by channel",
        "source": "components/channel-bars/index.tsx",
        "dataset": "by_channel",
        "sets": ["channel"],
        "options": { "target": 40 }
      }
    }
  ]
}
```

- `name` is the code's folder. Files are `.tsx`, `.ts`, `.jsx`, `.js`, `.css` and `.json`.
  Split a long component into several.
- `files` writes whole files, and `null` deletes one. To change part of a file, send `patches`:
  `[{ "path": "index.tsx", "find": "…", "replace": "…" }]`, where `find` occurs once.
- Read the code with `app.component.get` before changing it. Someone may have edited it.
- `dataset` is the main one, whose rows are the card's CSV. Name others in `also`.
- Two cards may share one folder, each with its own dataset and options.
- An app holds at most 24 custom components.

## The code

The entry file's default export is a React component:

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

### What it receives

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

- **Row keys** are full member names, such as `row["orders.count"]`. A date grouped by a
  `granularity` has it at the end: `row["sales.happened_at.day"]`, never
  `row["sales.happened_at"]`. A wrong key draws blanks and no error, so copy the names from
  `columns` in `dataset.run`.
- **Cells:** a number column holds numbers. A date is text such as `"2026-11-01T00:00:00.000"`
  with no time zone: take `.slice(0, 10)` for the day, and don't pass that to `new Date()`,
  which reads it as UTC. Any cell may be `null`. `format` writes it as –. Never show it as 0.
- **No data** is zero rows only when the dataset groups by something. With measures alone it is
  one row, with 0 for counts and sums and `null` for the rest, so test the values too before you
  draw `EmptyState` or a result.
- **`comparison`** needs `compare: true` on the dataset, and is `null` when the person compares
  nothing. Grouped by date alone, with no `order` or `limit`, its rows line up with `rows` by
  position, not by date.
- **`inputs`** change at once, and `data` follows. Dipper dims the card meanwhile, so draw no
  spinner. A value is `null` for no choice, text, a number, a list, dates (below), or
  `{ op, args }` when the person picked a rule such as "is not". Check its type before you
  print or compare it.
- **`size`** changes as the page does. Fill it, and don't fix a height. What doesn't fit scrolls,
  and is missing from exports.
- **`seriesColor`** matches other cards for values the theme maps (`theme.series.set`). Others
  take the next free color. Pass the dimension the value belongs to.

### What it may call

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

- **`setInput`** changes a filter for the whole app. The card must list it in `sets`. It works
  only just after a click, drag or key press in the card, never on load. Send text, a number, a
  list for a filter that takes several, or `null` to clear. It rejects with a reason to show,
  as when a required filter is cleared. To keep the marks nobody chose in view, give the card a
  dataset that doesn't read the filter it sets.
  - Dates are `{ operator: "on", date: "2026-11-05" }` or
    `{ operator: "between", start: "2026-11-01", end: "2026-11-30" }`. `null` means all dates.
    To undo a click, set the value `inputs` held before it, or `defaults[name]`.
  - A missing value isn't text, so never send "null" or "Unknown". Turn that click off, or send
    `{ op: "notSet", args: [] }`, which a filter used in SQL refuses.
- **`offerDownload`** adds "Export what's shown" to the card's menu, for rows the code worked
  out. Call it in an effect, and with `null` to take it away. Cells are text, numbers, true,
  false or null. It throws for anything else, such as a `Date`, and for over 10,000 rows, and a
  throw nothing catches fails the card. The dataset's own CSV is always there.
- **`holdReady`** makes exports wait until you call the function it returns, within 20 seconds.
  They already wait for data and for movement to stop, so use it only for something that starts
  late, such as an animation after a pause.

The code runs in a sandbox with no network, storage or web workers. It can't fetch, open links or
load outside images and fonts.

## Settings

`options.json` declares what an editor can change in the card's Edit menu, without code:

```json
{
  "target": { "type": "number", "title": "Target share", "default": 40, "min": 0, "max": 100 },
  "labels": { "type": "on_off", "title": "Show labels", "default": true },
  "shape": { "type": "choice", "title": "Shape", "choices": ["Bars", "Dots"], "default": "Bars" },
  "note": { "type": "text", "title": "Note", "help": "Shown under the chart." },
  "size_by": { "type": "field", "title": "Size by" }
}
```

An option with no `default` is `null` until an editor sets it: type it `string | null`. Write
`Options` as a `type`, not an `interface`. A `field` option names a member of the main dataset.
The card's `options` may only set what this file declares. Declare the few things people will
really change.

## Share one with every app

When another app wants the same component, share it instead of copying its code.

1. Draft it from the app: `app.component.share` with
   `{ "name": "workspace.channel_bars", "from": { "app": "weekly-sales", "name": "channel-bars" } }`,
   and `patches` or `files` in the same call for what must change.
2. **Open `index.tsx` with a comment** that says what it draws and when to use it.
3. **Name no columns in the code.** Declare each one in `options.json` as an option of type `field`,
   with `"required": true` when the code can't draw without it, and read `row[options.value]`. Then
   it works on any dataset.
4. Try it on a card with `source: workspace.channel_bars` in an app's draft, which draws your draft
   of it.
5. A developer or an admin publishes it with `draft.publish` and kind `component`. Then set `source`
   on the first app's card to the shared name, with its columns under `options`, so there is one copy.

Every app draws the newest published version. A version that would stop a published card is
refused: give new options a default, or publish it under a new name.

## Look

Use Dipper's tokens unless the person asks for another look.

- Tailwind classes work, with the tokens: `text-foreground`, `text-fg-2`, `text-fg-3`,
  `bg-sunken`, `border-line-faint`, `text-good`, `text-bad`, `rounded-control`,
  and the type sizes `text-display`, `text-headline`, `text-title`, `text-lead`, `text-body`,
  `text-label`, `text-caption` and `text-badge`. In CSS and SVG
  use `var(--theme-text)`, `var(--theme-text-2)`, `var(--theme-border-faint)`,
  `var(--theme-good)`, `var(--theme-prior)` for an earlier period, `var(--theme-card)` for the
  card's own background, and the others. They follow light and dark mode. The check names any
  token that doesn't exist.
- Don't repeat the card's title, or draw a card inside the card.
- Make what people click a `<button>`, or give an SVG mark `role="button"`, `tabIndex={0}`, an
  `aria-label` and Enter and Space. Show on focus what shows on hover, and give a chart an
  `aria-label` that says what it shows. Don't rely on color alone.
- CSS animation stops by itself for people who ask for less motion. Code that animates must
  check: `useReducedMotion()` from `motion/react`. Leave nothing moving forever, which slows
  exports.

`@dipper/kit` has pieces already on tokens:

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

A dataset by day, with its comparison:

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

A canvas or WebGL library can't read a CSS variable: give it `resolveColor("var(--theme-text)")`,
and again when `useDarkMode()` changes. A browser keeps about 16 WebGL scenes (`three`, `cobe`,
3D Plotly) for the whole page, so put them on a few cards at most, and dispose of each on unmount.

## Packages

Import any package Dipper supplies, by name: charts (`recharts`, `@visx/*`, `echarts`,
`@observablehq/plot`, `d3-*`), maps, tables, motion, 3D, dates, numbers and icons. Nothing is
installed. Read the list with `docs.get` and `{ "name": "custom-code-packages" }`, and choose
one package for a job. It says where a version may differ from the one you know, such as
TanStack Table 9.

## When it fails

- "This component didn't build" gives the compiler's message with the file and line.
- "This component ran into a problem" gives the error the code threw. Usually a member name is
  wrong, a cell or option was `null`, or `data` had no rows.
- "It didn't finish drawing" means the code loops, or never released `holdReady()`.
- Blank labels or dashes with no error usually mean a wrong row key.
- A failing card leaves the rest of the dashboard working, and can't be published.
