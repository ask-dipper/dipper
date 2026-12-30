---
title: Custom component SDK
for: everyone
commands: [app.edit, app.component.get, app.component.list, app.component.share, dataset.run, theme.series.set, app.create, routine.create, dbt.draft, metric.draft]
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

## Saving, running code and asking for actions

A card can do more than draw when its `capabilities` in `app.yaml` say so. Add them with
`app.edit`, and write the files behind them with its `app.code` op:

```json
[
  {
    "op": "app.code",
    "files": {
      "tables/notes.yaml": "name: notes\nwrite: viewers\ncolumns:\n  - name: channel\n    type: text\n    required: true\n  - name: text\n    type: text\n    required: true\n",
      "functions/forecast.py": "\"\"\"Projects the next week.\"\"\"\n\n\ndef run(rows: list[dict]):\n    return {\"next\": len(rows)}\n"
    }
  },
  {
    "op": "component.update",
    "id": "channels",
    "set": {
      "capabilities": { "tables": ["notes"], "functions": ["forecast"], "preferences": true }
    }
  }
]
```

```ts
type Viewer = { email: string; name: string; role: string };
type SavedRecord = {
  id: string;
  version: number; // up by one with each change
  data: Record<string, unknown>; // the table's columns
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
};
type FunctionResult = {
  label: string; // "Custom calculation", which the card should say
  function: string;
  summary?: string;
  warnings: readonly string[];
  values: Record<string, unknown>;
  tables: Record<string, { columns: readonly unknown[]; rows: readonly Row[]; truncated: boolean }>;
};
type Dipper = {
  user: { current: () => Promise<Viewer> }; // who is looking
  preferences: {
    get: (key: string) => Promise<unknown>; // null when unset
    set: (key: string, value: unknown) => Promise<unknown>;
  };
  tables: {
    find: (
      table: string,
      filter?: Record<string, unknown>, // exact matches
      options?: { limit?: number },
    ) => Promise<SavedRecord[]>;
    insert: (table: string, record: Record<string, unknown>) => Promise<SavedRecord>;
    update: (
      table: string,
      id: string,
      patch: Record<string, unknown>,
      options?: { version?: number }, // refuses when the record changed since
    ) => Promise<SavedRecord>;
    delete: (table: string, id: string) => Promise<{ deleted: true; id: string }>;
  };
  function: (name: string, params?: Record<string, unknown>) => Promise<FunctionResult>;
  actions: { request: (command: string, payload?: Record<string, unknown>) => Promise<unknown> };
};
const dipper: Dipper;
```

- **What each needs.** `preferences: true`, the table's name in `tables`, the function's in `functions`, or the command in `actions` (`app.create`, `routine.create`, `dbt.draft`, or `metric.draft`). `user.current` needs any one of them. A call for anything else is refused.
- **Tables and functions** are written as a [custom app's](custom-app-sdk.md#operational-table-schemas) are, and belong to the app, so two cards can share one. A table's `write` says who may save: `editors` unless you set `viewers` or `owner`.
- **In a draft**, records and preferences are kept apart from the live ones, and actions are refused. The first publish copies the draft's records unless the person says not to. In a screenshot only reads work.
- **`actions.request`** shows Dipper's own question first, and rejects when the person says no.
- **No `<form>`.** The frame can't submit one, so its `onSubmit` never runs. Save from a button's `onClick`.
- **Data** still comes from the card's `dataset` and `also`, never from a call.
- Only the app's own components can have capabilities, not one everyone here shares, and not in a notebook.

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

A card that saves a note, for one with `capabilities: { tables: [notes] }`:

```tsx
import { useEffect, useState } from "react";
import { dipper, type SavedRecord } from "@dipper/component-sdk";

const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default function Notes() {
  const [notes, setNotes] = useState<SavedRecord[]>([]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");

  useEffect(() => {
    dipper.tables.find("notes").then(setNotes, (error: unknown) => setProblem(words(error)));
  }, []);

  const save = async () => {
    try {
      const saved = await dipper.tables.insert("notes", { channel: "Web", text });
      setNotes((before) => [saved, ...before]);
      setText("");
      setProblem("");
    } catch (error) {
      setProblem(words(error));
    }
  };

  return (
    <div className="flex h-full flex-col gap-2 text-body">
      <div className="flex gap-2">
        <input
          aria-label="Note"
          className="grow rounded-chip border bg-card px-2"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button type="button" disabled={text === ""} onClick={() => void save()}>
          Save
        </button>
      </div>
      <ul className="overflow-y-auto">
        {notes.map((note) => (
          <li key={note.id}>{String(note.data["text"])}</li>
        ))}
      </ul>
      <p className="text-caption text-fg-3">{problem}</p>
    </div>
  );
}
```
