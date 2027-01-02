---
title: Custom code SDK
for: everyone
commands: [app.edit, app.component.get, app.custom.edit, app.custom.get, app.custom.check, app.custom.test, app.custom.interact, app.create, routine.create, dbt.draft, metric.draft, dataset.run, theme.series.set, app.table.find, draft.publish, draft.discard, app.table.insert, app.table.insert_many, app.table.update, app.table.delete, view.screenshot]
---

# Custom code SDK

The code of a [custom app](custom-apps.md) and of a
[custom component](custom-components.md) imports the same module. Dipper supplies it
when it compiles the code, so there is nothing to install:

```ts
import { dipper } from "@dipper/sdk";
```

Code written for `@dipper/app-sdk` or `@dipper/component-sdk` keeps working. Both are
older names for this module.

A custom app fills the page and reads its own data. A custom component draws one card of
a dashboard, which hands it its data.

| Part | Custom app | Custom component |
| --- | --- | --- |
| `dipper.user`, `dipper.preferences`, `dipper.tables`, `dipper.function`, `dipper.actions` | Yes | Yes, once the card has `capabilities` |
| `dipper.dataset`, `dipper.query`, `dipper.navigate`, `dipper.download` | Yes | No. Its data is in its props |
| [Props](#what-a-component-receives), `setInput`, `offerDownload`, `holdReady` | No | Yes |
| `@dipper/kit` | Yes | Yes |

## Calls to Dipper

Each call goes to the page around the frame, which checks it against what the code
declares, Dipper's own limits, and the person's role, groups, row policies and `pii`
scope. A refused call rejects with the reason, so show it.

Drafts keep preferences and records apart from the live ones, and block actions. In a
screenshot (`view.screenshot`, or the one a draft edit returns) only reads work, so a
picture never writes anything.

A test of a draft can save: `app.custom.interact`, `app.custom.test`, and a draft's screenshot
with `steps`. There `dipper.tables` and `dipper.preferences` work on a copy of the draft's
preview data, which is deleted when the run ends. Each run starts from a new copy. A test
of a published app only reads.

### Data, in a custom app

A component gets its data from the card's `dataset` and `also` instead.

- **`dipper.dataset(dataset, inputs?)`**
  - Runs a named dataset declared in `app.yaml` under `datasets`.
  - Requires `capabilities.datasets: [<dataset>]`.
  - Returns `Promise<{ columns, current: { dates, rows, truncated }, comparison, note, totals?, asOf }>`.
  - Allowed in read-only screenshots.
- **`dipper.query(query)`**
  - Runs an ad-hoc Cube `QueryInput` (`measures`, `dimensions`, `segments`, `timeDimensions`, `filters`, `order`, `limit`).
  - Every referenced member (including filter, segment, time-dimension, and order members) must be listed in `capabilities.queries`.
  - Returns `Promise<{ columns, rows, total?, truncated, asOf }>`. `asOf` is the time the data is complete up to, as an ISO instant, or `null` when Dipper doesn't know, as for `dipper.dataset`.
  - Allowed in read-only screenshots.

### The person

- **`dipper.user.current()`**
  - Returns `Promise<{ email: string; name: string; role: string }>` for the signed-in viewer.
  - In a custom app it needs no capability. A card needs any one.
  - Allowed in read-only screenshots.

### Other pages and files, in a custom app

- **`dipper.navigate(path)`**
  - Navigates the host page to an internal Dipper path starting with `/` (no scheme or protocol-relative `//`).
  - Returns `Promise<{ path: string }>`.
  - Blocked in read-only screenshots.
- **`dipper.download({ name, rows, separator? })`**
  - Saves a text file to the person's computer, such as an order in the layout a supplier's tool imports.
  - `rows` is every line of the file in order, each a list of cells: `[["SKU", "Qty"], ["TOTE-01", 600]]`. Headings are a row like any other, so leave them out, or put lines above them, when the format needs that. A cell is text, a number, `true`, `false` or `null` for empty.
  - `name` ends in `.csv`, `.tsv` or `.txt`. Dipper adds `.csv` to any other name, and puts a dash in place of a character a file name can't hold.
  - `separator` is `","` unless you give `";"`, `"\t"` or `"|"`. Dipper adds the quotes.
  - Text that starts with `=`, `+`, `-` or `@` gets an apostrophe in front, so a spreadsheet doesn't run it. Pass numbers as numbers, not text. Give a date as text in the format the other tool wants.
  - Holds 10,000 rows of 200 cells. Requires no capability entry, and works in drafts. Dipper logs who downloaded and how many rows, never what was in them.
  - Returns `Promise<{ name: string; rows: number }>` once the browser has the file. Call it from a click.
  - In a screenshot or `app.custom.interact` it checks the rows and saves nothing. The result lists a `download` read with its row count, or the problem with the file, so a check can prove the button works.

### Personal preferences

Per-user preferences are private to the signed-in person and isolated between
draft previews and the published app. Use them instead of `localStorage` or
`sessionStorage`.

- **`dipper.preferences.get(key)`**
  - Requires `capabilities.preferences: true`.
  - Returns `Promise<unknown>` (`null` when unset).
  - Allowed in read-only screenshots.
- **`dipper.preferences.set(key, value)`**
  - Requires `capabilities.preferences: true`. Pass `null` to clear a key.
  - Returns `Promise<unknown>`.
  - Blocked in read-only screenshots.

### Shared operational tables

Operational tables store typed team records (such as notes, outreach stages, or
saved scenarios) defined in `tables/<table>.yaml`. Draft previews use isolated
scratch storage so experiments never change live records.

`draft.publish` and `draft.discard` delete the records and preferences saved in the
draft's previews. Nothing is copied to the live tables, on a first publish too.

To load several records at once from the CLI or an MCP client, use
`app.table.insert_many`, which takes up to 500 and inserts all of them or none.

Each returned `SavedRecord` has the shape:

```ts
{
  id: string;
  version: number;
  data: Record<string, unknown>;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
```

All table methods require `capabilities.tables: [<table>]` and a matching
`tables/<table>.yaml` file:

- **`dipper.tables.find(table, filter?, options?: { limit?: number })`**
  - Matches column values exactly, newest first (`limit` 1–10,000).
  - Returns `Promise<SavedRecord[]>` with every match when you leave `limit` out. It fails past 10,000 matches instead of leaving some out.
  - Allowed in read-only screenshots.
- **`dipper.tables.page(table, filter?, options?: { limit?: number; offset?: number })`**
  - Reads one page, newest first: 100 records unless `limit` says otherwise, after skipping `offset`.
  - Returns `Promise<{ records: SavedRecord[]; total: number }>`. `total` counts every match, so an app can say how many there are.
  - Allowed in read-only screenshots.
- **`dipper.tables.insert(table, record)`**
  - Validates `record` against the table schema and honors its `write` access policy (`editors` by default).
  - Returns `Promise<SavedRecord>`.
  - Blocked in read-only screenshots.
- **`dipper.tables.update(table, id, patch, options?: { version?: number })`**
  - Merges column updates into the record as it is now, so two people changing different columns at once both keep their changes. Pass `version` to refuse instead when the record changed since; a stale version fails with a conflict.
  - Returns `Promise<SavedRecord>`.
  - Blocked in read-only screenshots.
- **`dipper.tables.delete(table, id)`**
  - Removes one record by `id`.
  - Returns `Promise<{ deleted: true; id: string }>`.
  - Blocked in read-only screenshots.

### On-demand Python functions

- **`dipper.function(name, params?)`**
  - Runs `functions/<name>.py` inside Dipper's isolated, no-network Python sandbox. Each entry of `params` is an argument of its `run`.
  - Requires `capabilities.functions: [<name>]` and a configured sandbox runtime.
  - Returns `Promise<{ label: "Custom calculation"; function: string; summary?: string; warnings: string[]; values: Record<string, unknown>; tables: Record<string, { columns; rows; truncated }>; ms: number }>`, the same as every saved function.
  - Always label Python results as **Custom calculation**.
  - Blocked in read-only screenshots.

### Host-confirmed actions

- **`dipper.actions.request(command, payload?)`**
  - Requests an allowlisted Dipper command: `app.create`, `routine.create`, `dbt.draft`, or `metric.draft`.
  - Requires `capabilities.actions: [<command>]`.
  - Dipper shows a host-owned confirmation dialog outside the app frame before executing.
  - Returns `Promise<unknown>` (the command's result).
  - Published apps only — blocked in drafts and read-only screenshots.

### Declare what the code uses

A custom app lists its `capabilities` once, in `app.yaml`. A component lists them on its
card, without `datasets` and `queries`. Tables and functions belong to the app, so two
cards can share one. Change a custom app's list and files with `app.custom.edit`. For a
card, write the files with `app.edit`'s `app.code` op, in the same edit:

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

A component in a notebook can't have capabilities.

The frame can't submit a `<form>`, so its `onSubmit` never runs. Save from a button's
`onClick`.

## What a component receives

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

## What a component can tell its dashboard

Import these functions from `@dipper/sdk`. In a custom app, `setInput` and `offerDownload` are refused.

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

## Operational table schemas

Define each shared table in `tables/<name>.yaml`:

```yaml
name: winback_notes
description: Outreach notes keyed by customer
primaryKey: id
keyedBy: customer_id
write: editors # viewers | editors | owner (defaults to editors)
columns:
  - name: customer_id
    type: text
    required: true
    references: customers.id
  - name: stage
    type: text
    default: outreach
    enum: [outreach, replied, closed]
  - name: note
    type: text
    description: Short context for teammates
```

Supported column types are `text`, `number`, `integer`, `boolean`, `date`,
`timestamp`, and `json`. `created_at`, `updated_at`, and `updated_by` are reserved
and managed by Dipper automatically. Only additive schema changes are allowed
after publish: you cannot drop tables, drop columns, change column types, tighten
enums, or add required columns without a default.

## Python function contract

An app's function is written like any saved function. Place it at
`functions/<name>.py`, open it with a docstring, and define `run(...)`. Give each
argument a type: a value that doesn't fit its type is refused, and an argument without a
type takes any value. A DataFrame it returns comes back under `tables`, and
anything else under `values`. A number that isn't finite comes back as null.

```python
"""Projects the margin after a discount."""


def run(discount: float = 0.1):
    return {"projected_margin": round(0.62 - discount, 4)}
```

The code calls it with `await dipper.function("margin", { discount: 0.15 })` and
reads `values.projected_margin`. To pass rows, use a `list[dict]` argument.

A run may take 60 seconds. It has no network access and can't read through
Dipper. A run equal to an earlier one that day may return the earlier result.

## A custom app's starter files

When you call `app.create` with `kind: custom` and without any files, Dipper creates a React
component in `src/App.tsx`. Set `entry` to choose another file under `src/`.
A `.tsx` or `.jsx` entry contains the component itself. A plain `.ts` or `.js`
entry exports the component from `src/Starter.tsx` or `src/Starter.jsx`,
respectively. Edit the component file to change what the app shows.

If you supply files, include the entry and any modules it imports.
Dipper keeps your files as supplied.

## A custom app's tests

Files named `tests/<name>.test.ts` test the app's own calculations with made-up
inputs. Import `test` and `expect` from `@dipper/app-test`, which works only
there, and the code under test from `../src/`. Dipper runs them with
`app.custom.test` in an isolated page with no data, network or host, so every
`dipper` call fails. A test may take 5 seconds and a file 15 seconds.

## Packages

The code can import any of the
[packages Dipper supplies](custom-code-packages.md): charts, tables, maps, icons,
form parts, motion, dates, and more. There is nothing to install.

Tailwind classes work, with names for Dipper's tokens such as `bg-card`,
`text-ink-2`, and `text-good`.

Relative imports (`./`, `../`) within the code's own folder are supported. External
URLs, CSS `@import`, `import.meta.url`, `import.meta.glob`, `fetch`, `WebSocket`, `EventSource`,
`localStorage`, `sessionStorage`, `document.cookie`, `window.parent`, and `eval`
are blocked.

## Custom fonts

Code can use up to 8 fonts that Dipper doesn't have. The code can't load one itself, so
list them in `fonts` and Dipper's server puts them in the frame. A custom app's list goes in
`app.create` or `app.custom.edit`. A component's goes on its card:

```json
[
  {
    "op": "component.update",
    "id": "channels",
    "set": { "fonts": ["Playfair Display", "Space Grotesk:wght@400;700"] }
  }
]
```

Each entry is one of these:

- A Google Fonts family, with its weights after a colon if you need certain ones.
- An HTTPS address of a font stylesheet, or of a `.woff2`, `.woff`, `.ttf` or `.otf` file of up
  to 512 KB. A file's family is its name without the ending, so `BrandSans.woff2` is `BrandSans`.
  Addresses outside Google Fonts need the proxy that lets Dipper read web pages.

Then name the family in CSS, with a fallback: `font-family: "Playfair Display", serif`. To
change all the text at once, set `--theme-font`. A font that can't be fetched shows the
fallback and no error, so check a picture of the draft.

## Design tokens

These are all the names, with the value each has in light and dark mode. Use them as
CSS variables, such as `var(--theme-card)`. They are in every app and component
already, and change with the person's mode.

- The accent here is coral, the default. Each person picks their own.
- Series colors are the default palette's. A component gets its dashboard's from
  `seriesColor`.
- Each text size has a Tailwind class, such as `text-body` for `--theme-size-body`.
  So do corners (`rounded-card`), shadows (`shadow-pop`) and status colors (`text-good`).
- There are no spacing tokens. Use Tailwind's scale, such as `p-4` and `gap-3`.

| Token | Light | Dark | For |
| --- | --- | --- | --- |
| `--theme-page` | `#eff3f8` | `#0b0d12` | An app's background |
| `--theme-card` | `#ffffff` | `#181c23` | Cards and panels |
| `--theme-popover` | `#ffffff` | `#1d2027` | Menus, tooltips and dialogs |
| `--theme-hover` | `#e6ecf3` | `#22262d` | A row or control under the pointer |
| `--theme-selected` | `#e3eefb` | `#1b2a3d` | A chosen row |
| `--theme-sunken` | `#e9eef4` | `#21252d` | Fills and wells inside a card |
| `--theme-scrim` | `rgb(16 24 40 / 0.18)` | `rgb(0 0 0 / 0.5)` | The veil behind an open dialog |
| `--theme-text` | `#1f2430` | `#eceef2` | Main words and numbers |
| `--theme-text-2` | `#545b69` | `#b0b6c1` | Supporting words |
| `--theme-text-3` | `#606978` | `#959caa` | Faint words, such as captions |
| `--theme-border-faint` | `#e4e9f0` | `#20242b` | Lines inside a card |
| `--theme-border` | `#d5dce6` | `#333944` | Outlines |
| `--theme-border-strong` | `#b4bfcd` | `#4c5462` | Outlines that must stand out |
| `--theme-accent` | `var(--theme-accent-coral)` | Same | Small marks, never charts or number tiles |
| `--theme-accent-foreground` | `var(--theme-accent-coral-foreground)` | Same | Words on it |
| `--theme-accent-strong` | `var(--theme-accent-coral-strong)` | Same | The accent as text |
| `--theme-accent-tint` | `var(--theme-accent-coral-tint)` | Same | A highlighted row |
| `--theme-primary` | `#1f2430` | `#eceef2` | The one filled button |
| `--theme-primary-foreground` | `#ffffff` | `#14161b` | Words on it |
| `--theme-destructive` | `#c62f2b` | `#ff6b63` | A button that deletes |
| `--theme-destructive-foreground` | `#ffffff` | `#ffffff` | Words on it |
| `--theme-good` | `#1d7a45` | `#4cc07a` | Better |
| `--theme-good-bg` | `#e2f4e8` | `#133022` | Behind it |
| `--theme-bad` | `#c62f2b` | `#ff7a72` | Worse |
| `--theme-bad-bg` | `#fde6e4` | `#3b1a19` | Behind it |
| `--theme-neutral` | `#5b6170` | `#b0b6c1` | No change |
| `--theme-neutral-bg` | `#edf1f6` | `#22262d` | Behind it |
| `--theme-warning` | `#9a6200` | `#e9a93a` | Needs care |
| `--theme-warning-bg` | `#fdf1dc` | `#33260f` | Behind it |
| `--theme-info` | `#2867b2` | `#4f9ef0` | For information |
| `--theme-info-bg` | `#e3eefb` | `#1b2a3d` | Behind it |
| `--theme-series-1` | `#1f5fae` | `#4f9ef0` | Chart series 1 |
| `--theme-series-2` | `#b8801f` | `#daa442` | Chart series 2 |
| `--theme-series-3` | `#548264` | `#54946f` | Chart series 3 |
| `--theme-series-4` | `#7277b5` | `#b2b7fa` | Chart series 4 |
| `--theme-series-5` | `#3c8d90` | `#5fc2c8` | Chart series 5 |
| `--theme-series-6` | `#995b9d` | `#c07fc4` | Chart series 6 |
| `--theme-series-7` | `#5c6a7d` | `#8c9bb2` | Chart series 7 |
| `--theme-series-8` | `#8a7a3a` | `#b0a25e` | Chart series 8 |
| `--theme-series-other` | `#8e949d` | `#606773` | The rest, grouped |
| `--theme-prior` | `#8f95a0` | `#6b7280` | Prior-period and budget lines, dashed |
| `--theme-chart-grid` | `#eceef2` | `#252930` | Grid lines |
| `--theme-radius-card` | `16px` | Same | Cards |
| `--theme-radius-control` | `12px` | Same | Buttons and fields |
| `--theme-radius-md` | `10px` | Same | Boxes inside a card |
| `--theme-radius-chip` | `8px` | Same | Chips |
| `--theme-radius-mark` | `4px` | Same | Small marks |
| `--theme-shadow-card` | `0 0 0 1px var(--theme-border), 0 1px 2px rgb(16 24 40 / 0.05)` | `0 0 0 1px var(--theme-border), 0 1px 2px rgb(0 0 0 / 0.3)` | A card. It draws the outline, so add no border |
| `--theme-shadow-pop` | `0 4px 12px rgb(16 24 40 / 0.08), 0 16px 40px rgb(16 24 40 / 0.12)` | `0 4px 12px rgb(0 0 0 / 0.35), 0 16px 40px rgb(0 0 0 / 0.4)` | Menus and tooltips |
| `--theme-shadow-panel` | `0 12px 40px rgb(16 24 40 / 0.18)` | `0 16px 48px rgb(0 0 0 / 0.6)` | Dialogs and side panels |
| `--theme-size-display` | `1.75rem` | Same | 28px: the one big number |
| `--theme-size-headline` | `1.25rem` | Same | 20px: a page title |
| `--theme-size-title` | `1.125rem` | Same | 18px: a section title |
| `--theme-size-lead` | `1rem` | Same | 16px: opening words |
| `--theme-size-body` | `0.875rem` | Same | 14px: most text |
| `--theme-size-label` | `0.8125rem` | Same | 13px: labels |
| `--theme-size-caption` | `0.78125rem` | Same | 12.5px: captions |
| `--theme-size-badge` | `0.6875rem` | Same | 11px: badges |
| `--theme-focus` | `3px solid var(--theme-accent)` | Same | A control's focus outline |
| `--theme-quick` | `150ms` | Same | A change of color |
| `--theme-move` | `240ms` | Same | A change of place or size |
| `--theme-ease` | `cubic-bezier(0.32, 0.72, 0, 1)` | Same | Every transition |
| `--theme-font` | `"Plus Jakarta Sans Variable", ui-sans-serif, system-ui, sans-serif` | Same | All text |
| `--theme-font-numbers` | `var(--theme-font)` | Same | Numbers, with `tabular-nums` |

## Fixed dataset date ranges

A dataset's `timeDimension.dateRange` does not require a `$input` date picker.
For apps that need a fixed or rolling window with no picker, pass:

- A relative phrase such as `"last 12 months"`, `"last 30 days"`, `"last 4 completed weeks"`, `"this month"`, `"last month"`, `"today"`, or `"yesterday"`.
- A structured date-range object such as `{ operator: "in_last", count: 12, unit: "month", completed: true, compare: "previous_period" }`.
- An explicit inclusive `[start, end]` tuple such as `["2025-01-01", "2025-12-31"]`.

Use a `$input` reference (for example `"$dates"`) when the app binds to a
`date_range` input control.

## Screenshots and iterating

When `DIPPER_WEB_URL` is configured, both Dipper chat and MCP return a draft
screenshot with `app.create` and `app.custom.edit`, and you can re-capture
anytime with `view.screenshot` (`{ "app": "<id>", "draft": true }`). To picture a
dialog, menu or tab that isn't there when the app opens, add the `steps` that open it, as
in `app.custom.interact`: `{ "app": "<id>", "draft": true, "steps": [{ "click": "Open card" }] }`.
Nothing the steps save is kept, and if one fails there is no picture. Use
`patches` in `app.custom.edit` for targeted search-and-replace edits instead of
resending large files inline, and pass `paths` to `app.custom.get` to read only
selected files.

## Examples

Interactive bar share card with `setInput`, `offerDownload`, `seriesColor` (matching `theme.series.set`), and `options`:

```tsx
import { useEffect, useState } from "react";
import { offerDownload, setInput, type ComponentProps, type Row } from "@dipper/sdk";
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
import type { ComponentProps } from "@dipper/sdk";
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
import { dipper, type SavedRecord } from "@dipper/sdk";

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
