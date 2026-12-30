---
name: build-a-custom-component
description: Write a dashboard card in React code with the app's data, filters, settings, and downloads. Use when no built-in or shared card type draws what is needed.
---

A custom component is one card on a dashboard, drawn by React code in that app or shared
across the workspace. Dipper runs its datasets and hands the code the results, so filters,
access, dates, card chrome, loading, and error states work like every other card.

Try built-in chart types first, then shared components via `app.component.list` (use its
name as `source`, e.g. `workspace.channel_bars`). When the whole screen needs custom code,
load `build-a-custom-app` with `skill.get` instead.

For the full `@dipper/component-sdk` and `@dipper/kit` TypeScript signatures and complete
TSX examples, call `docs.get` with `{ "name": "custom-component-sdk" }`. For allowed
packages, call `docs.get` with `{ "name": "custom-code-packages" }`.

## Workflow

1. **Settle what it shows.** One question, the dataset that answers it, what a click
   does, and what an editor will want to configure later.
2. **Get the data right first.** Reuse an app dataset or add one with `dataset.add`
   grouped by exactly what you draw. Do sums and joins in the dataset, not in React.
3. **Write code and card in one edit.** Send `component.code` with the files, then
   `component.add` with the card, in one `app.edit` call.
4. **Inspect the screenshot.** Fix clipped labels, overlaps, empty space, and unreadable
   colors. `app.check` checks data and TypeScript compilation, not layout. Call
   `view.screenshot` (`draft: true`) for other sizes or filter values.
5. **Publish when asked.** Dipper compiles and renders it once more and refuses failures.

## Files and edits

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

- `name` is the code folder; allowed extensions are `.tsx`, `.ts`, `.jsx`, `.js`, `.css`,
  and `.json` (up to 24 custom components per app).
- `files` writes whole files (`null` deletes). Use `patches` (`[{ "path", "find", "replace" }]`)
  for targeted edits, and read current code with `app.component.get` first.
- `dataset` is the primary dataset (also powers the card's CSV); list extra datasets in
  `also`. Multiple cards can share one folder with different datasets and `options`.

## Key runtime rules

- **Row keys** are full member names (`row["orders.count"]`). A granular time dimension
  ends with its granularity (`row["sales.happened_at.day"]`). Copy exact names from
  `dataset.run` `columns`—wrong keys render blanks without errors.
- **Cells & dates:** numbers are `number`, dates are timezone-free strings like
  `"2026-11-01T00:00:00.000"` (use `.slice(0, 10)`, never `new Date()` which parses UTC).
  Any cell can be `null`; `format` renders `–`—never display `null` as `0`.
- **Empty data:** grouped datasets have `rows.length === 0`; ungrouped measure-only
  datasets return one row of `0`/`null`, so check values before deciding to render
  `<EmptyState />`.
- **Comparison:** requires `compare: true` on the dataset. Grouped by date alone with no
  `order`/`limit`, `data.comparison.rows` aligns with `data.rows` by index.
- **Inputs & size:** `inputs` updates immediately while `data` reloads (Dipper dims the
  card—don't render a spinner). Fill `size` (`width`, `height`) without fixed heights.
- **SDK calls (`@dipper/component-sdk`):**
  - `setInput(name, value)` updates an app filter listed in `sets` (only on user gesture,
    never on load; reject errors should be shown). Give the card a dataset that ignores
    the filter it sets if unselected marks should stay visible.
  - `offerDownload(offer | null)` adds "Export what's shown" in an effect (≤10,000 rows,
    primitive cells only).
  - `holdReady()` pauses exports up to 20s only for delayed animations.
  - `dipper` saves records, keeps preferences, runs Python and asks for actions, once the
    card declares them (below).
- **Sandbox:** no network, storage, web workers, external fonts, or external links.

## Saving records, Python and actions

A card only draws unless its `capabilities` say more. Send the files and the card in one
`app.edit`:

```json
[
  {
    "op": "app.code",
    "files": {
      "tables/notes.yaml": "name: notes\nwrite: viewers\ncolumns:\n  - name: text\n    type: text\n    required: true\n"
    }
  },
  {
    "op": "component.update",
    "id": "channel_bars",
    "set": { "capabilities": { "tables": ["notes"] } }
  }
]
```

- `tables`, `functions` and `actions` list names, and `preferences` is `true`. Declare only
  what the card uses. Two cards can name the same table.
- Call them with `dipper.tables`, `dipper.function`, `dipper.preferences` and
  `dipper.actions.request` from `@dipper/component-sdk`, and show what a rejected call says.
- Save from a button's `onClick`. The frame blocks `<form>`, so `onSubmit` never runs.
- Pick the table's `write` with the person: `editors` (the default), `viewers` or `owner`.
- After a publish a table can gain columns, but never lose one or be removed.
- Data for charts still comes from `dataset` and `also`.
- A shared component or a notebook's card can't have capabilities.

## Settings (`options.json`)

Declare editable card settings without code:

```json
{
  "target": { "type": "number", "title": "Target share", "default": 40, "min": 0, "max": 100 },
  "labels": { "type": "on_off", "title": "Show labels", "default": true },
  "shape": { "type": "choice", "title": "Shape", "choices": ["Bars", "Dots"], "default": "Bars" },
  "note": { "type": "text", "title": "Note", "help": "Shown under the chart." },
  "size_by": { "type": "field", "title": "Size by" }
}
```

Options without `default` are `null` until set. Define `Options` as a `type` (not an
`interface`). Keep options minimal—only what editors will actually change.

## Share across apps

Share instead of copying when another app needs the same component:

1. Draft from the app with `app.component.share` (`name: "workspace.<name>"`, `from`, and
   `patches`/`files` for generalization).
2. Open `index.tsx` with a short comment explaining what it draws and when to use it.
3. Remove hardcoded column names—declare each as a `type: "field"` option (`required: true`
   when essential) and read `row[options.<key>]`.
4. Test on a draft card with `source: "workspace.<name>"`.
5. A developer or admin publishes with `draft.publish` (`kind: "component"`). Update the
   original card's `source` and `options` so one copy exists. Give new options defaults so
   published cards never break.

## Visual design and `@dipper/kit`

- Use Dipper tokens by default: Tailwind (`text-foreground`, `text-fg-2`, `text-fg-3`,
  `bg-sunken`, `border-line-faint`, `text-good`, `text-bad`, `rounded-control`,
  `text-display`..`text-badge`) or CSS vars (`--theme-text`, `--theme-card`,
  `--theme-prior`, etc.). They adapt to light and dark mode.
- Don't repeat the card's title or nest a card inside the card.
- Use `<button>` or keyboard-accessible SVG marks (`role="button"`, `tabIndex={0}`,
  `aria-label`, Enter/Space), don't rely on color alone, respect `useReducedMotion()`,
  and avoid infinite animations.
- Use `@dipper/kit` (`LineChart`, `BarChart`, `Legend`, `Tooltip`, `ChangeNumber`,
  `EmptyState`, `Slider`, `textOn`, `resolveColor`, `useDarkMode`) and `seriesColor(value, dim)`
  for consistent styling. For Canvas/WebGL, pass `resolveColor("var(--theme-text)")` and
  re-resolve on `useDarkMode()` changes; dispose WebGL contexts on unmount.

## Troubleshooting

- **"This component didn't build"** — TypeScript/bundle error with file and line.
- **"This component ran into a problem"** — runtime throw (usually wrong member name,
  `null` cell/option, or empty `data`).
- **"It didn't finish drawing"** — infinite loop or unreleased `holdReady()`.
- **Blanks/dashes with no error** — wrong row key (check `dataset.run` `columns`).
