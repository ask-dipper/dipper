---
title: Custom app SDK
for: everyone
commands: [app.custom.create, app.custom.edit, app.custom.get, app.custom.check, app.custom.test, app.custom.interact, app.create, routine.create, dbt.draft, metric.draft, app.table.find, app.publish, app.table.insert, app.table.insert_many, app.table.restore, app.table.update, app.table.delete, view.screenshot]
---

# Custom app SDK

Custom apps talk to Dipper through `@dipper/app-sdk`, a **virtual module** injected
by Dipper's server-side Vite bundler when the app is compiled. It is **not**
published on npm and does not need to be installed — import it directly in any
module under `src/`:

```ts
import { dipper } from "@dipper/app-sdk";
```

Every method communicates with the host page over a validated `postMessage`
bridge. Access follows the intersection of the app's declared `capabilities` in
`app.yaml`, Dipper's platform allowlist, and the signed-in viewer's own roles,
groups, row policies, and `pii` scope.

## Starter files

When you call `app.custom.create` without any files, Dipper creates a React
component in `src/App.tsx`. Set `entry` to choose another file under `src/`.
A `.tsx` or `.jsx` entry contains the component itself. A plain `.ts` or `.js`
entry exports the component from `src/Starter.tsx` or `src/Starter.jsx`,
respectively. Edit the component file to change what the app shows.

If you supply files, include the entry and any modules it imports.
Dipper keeps your files as supplied.

## SDK methods

Draft previews run against isolated scratch storage for preferences and shared
tables, and block host actions. When Dipper takes a read-only screenshot (via
`view.screenshot` or automatically on draft writes), only read methods run;
mutating methods reject with an error so capturing an image never writes data.

### Governed data reads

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

### Viewer and navigation

- **`dipper.user.current()`**
  - Returns `Promise<{ email: string; name: string; role: string }>` for the signed-in viewer.
  - Requires no capability entry.
  - Allowed in read-only screenshots.
- **`dipper.navigate(path)`**
  - Navigates the host page to an internal Dipper path starting with `/` (no scheme or protocol-relative `//`).
  - Returns `Promise<{ path: string }>`.
  - Blocked in read-only screenshots.

### Files to download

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

An app's first `app.publish` copies the draft's records to the live tables,
unless you pass `records: "keep"`. Every later publish leaves them out. Dipper
keeps the records a publish leaves out for 30 days: read them with
`app.table.find` and `kept: true`, and add them to the live table with
`app.table.restore`. Discarding a draft keeps its records for 30 days too. Pass
`draft: true` to `app.table.restore` to add them to a draft, for an app that was
never published or a table the live app doesn't have. `app.custom.check` with `draft: true` counts the draft's
records under `review.records`. Draft preferences are cleared by every publish and discard.

To load several records at once from the CLI or an MCP client, use
`app.table.insert_many`, which takes up to 500 and inserts all of them or none.

Each returned `CustomRecord` has the shape:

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
  - Returns `Promise<CustomRecord[]>` with every match when you leave `limit` out. It fails past 10,000 matches instead of leaving some out.
  - Allowed in read-only screenshots.
- **`dipper.tables.page(table, filter?, options?: { limit?: number; offset?: number })`**
  - Reads one page, newest first: 100 records unless `limit` says otherwise, after skipping `offset`.
  - Returns `Promise<{ records: CustomRecord[]; total: number }>`. `total` counts every match, so an app can say how many there are.
  - Allowed in read-only screenshots.
- **`dipper.tables.insert(table, record)`**
  - Validates `record` against the table schema and honors its `write` access policy (`editors` by default).
  - Returns `Promise<CustomRecord>`.
  - Blocked in read-only screenshots.
- **`dipper.tables.update(table, id, patch, options?: { version?: number })`**
  - Merges column updates into the record as it is now, so two people changing different columns at once both keep their changes. Pass `version` to refuse instead when the record changed since; a stale version fails with a conflict.
  - Returns `Promise<CustomRecord>`.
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

The app calls it with `await dipper.function("margin", { discount: 0.15 })` and
reads `values.projected_margin`. To pass rows, use a `list[dict]` argument.

A run may take 60 seconds. It has no network access and can't read through
Dipper. A run equal to an earlier one that day may return the earlier result.

## Test files

Files named `tests/<name>.test.ts` test the app's own calculations with made-up
inputs. Import `test` and `expect` from `@dipper/app-test`, which works only
there, and the code under test from `../src/`. Dipper runs them with
`app.custom.test` in an isolated page with no data, network or host, so every
`dipper` call fails. A test may take 5 seconds and a file 15 seconds.

## Packages

Code in `src/` can import any of the
[packages Dipper supplies](custom-code-packages.md): charts, tables, maps, icons,
form parts, motion, dates, and more. There is nothing to install. It can also
import Dipper's own modules: `@dipper/app-sdk`, and `@dipper/kit` with a tooltip,
legend, number with its change, empty state, and simple charts on Dipper's tokens.

Tailwind classes work, with names for Dipper's tokens such as `bg-card`,
`text-ink-2`, and `text-good`.

Relative imports (`./`, `../`) within the app folder are supported. External
URLs, CSS `@import`, `import.meta.url`, `import.meta.glob`, `fetch`, `WebSocket`, `EventSource`,
`localStorage`, `sessionStorage`, `document.cookie`, `window.parent`, and `eval`
are blocked.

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
screenshot with `app.custom.create` and `app.custom.edit`, and you can re-capture
anytime with `view.screenshot` (`{ "app": "<id>", "draft": true }`). Use
`patches` in `app.custom.edit` for targeted search-and-replace edits instead of
resending large files inline, and pass `paths` to `app.custom.get` to read only
selected files.
