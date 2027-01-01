---
name: build-a-dashboard
description: Design, draft, and verify a dashboard, report, or chart app. Use when creating a new dashboard or making a substantial redesign.
---

Start with the decision the reader needs to make. For a live grid with formulas or
editable assumptions, load `build-a-spreadsheet` with `skill.get`; for a 16:9 presentation
or slide deck, load `build-a-deck` with `skill.get`. Don't create a second app to make a
small change to an existing one.

## Workflow

1. **Clarify only what's missing.** If the person already named the numbers or question,
   start immediately. Otherwise ask one question at a time and stop once you know enough.
   Don't ask who the app is for: it starts as a private draft, and sharing comes at the end.
2. **Check for duplicates and real fields.** Run `app.list` first; if a similar app
   exists, offer to open or update it. Use `discover` for real metrics and dimensions—never
   guess field names. If part of the request needs data Dipper doesn't have, say so and
   leave it out.
3. **Propose briefly.** Outline the title and each section/card with the question it
   answers, leading with the most important number. Ask whether to go ahead.
4. **Describe commands before first use.** Check `command.describe` on `app.edit` (with
   `op`, `type`, and `field` for `component.add` / `component.update`). This workflow
   requires write permission; on a read-only connection, ask the person to continue in
   Dipper chat or reconnect with write permission.
5. **Create and build in one edit.** Run `app.create` with a lowercase hyphenated `app`
   id and `title`. Then send one `app.edit` with ops in order: inputs, datasets,
   components. Without `at`, tiles stack at default sizes (KPI 4×8, chart/table 12×22);
   set `at` (`x`, `y`, `w`, `h` on a 12-column grid from 0) to pair charts side by side.
   - For a driver tree, load `build-a-driver-tree` with `skill.get`.
   - For a custom card in React, load `build-a-custom-component` with `skill.get`.
   - For US geography/maps, read `docs.get` `{ "name": "us-maps" }`.
   - For Python calculations (such as a forecast), use a saved function dataset
     (`source: function` with `how`); draft with `function.draft` if none fits and label
     what it shows as an estimate, not a reported figure.
6. **Verify data and draft.** Read the returned `check`, or run `app.check` with
   `draft: true` when none came back, and fix any failed component with `component.update` or `draft.undo`. Review warnings (raw labels, excessive
   precision, cut-off table headers, stacked full-width charts, uneven neighbors, orphan
   headings) while keeping layouts or formats the person explicitly requested.
   - Read `draft.get` so `problems` is empty, or `cubeDrafts.needed` is all that is
     left, and you have the current `version`.
     If `cubeDrafts` is present, tell the person which unpublished cube drafts are used
     and that `cubeDrafts.needed`, if set, publishes with the app.
   - Verify numbers independently before reporting a match: run `app.check` with
     `draft: true`, the same inputs, and unrounded `expected` values (for example
     `[{"component":"headline","current":60,"comparison":45}]`), and inspect chart rows
     with `dataset.run` (`draft: true`). Report both sides of any mismatch. Never publish
     to verify.
7. **Visual review before publishing.** Take and inspect `view.screenshot` with
   `draft: true` (if unavailable, ask the person for a screenshot). Fix clipped labels,
   crowded legends, empty tiles, or awkward gaps. Publish only when asked.
8. **Publish, open, and recheck.** Publish with `draft.publish` and the reviewed `version`.
   With `cubeDrafts.needed`, use one `draft.publish` with `drafts` instead, holding each of
   those and `{ kind: app, name, version }`.
   Open with `view.open` (`page: "app"`, or share the returned link outside chat). In
   Dipper chat, take a final `view.screenshot` on the published app (omit `inputs` unless
   the open page matches this app). Once happy, offer to share with `app.set`.

## Filters and segments

- “Show this quarter” changes the current view (`view.open` with input values); “make
  this quarter the default” edits the app. Ask if unclear.
- Read `app.filters` (`draft: true` for a draft) before and after edits: splitting a
  shared dataset changes source IDs. Use `input.configure` to connect every intended
  source (including comparison and trend datasets) or `null` to disconnect; use
  `input.options` for valid values and respect locks. Report any cards left unconnected.
- For published Cube segments from `discover`, prefer a fixed `segments` entry on the
  dataset, or add an optional picker with `input.add` (`type: select`, `multiple: true`,
  `segments: true`) connected via `segmentInputs`.
- Test filter changes with `app.check` on the default and a contrasting value.

## Data consistency and overlays

- Align date basis, currency, units, and grain across tiles. Flag partial periods and
  missing freshness. Never treat missing values as zero.
- When a target, threshold, or axis bound lives in data, bind `{ dataset, field }`
  instead of hardcoding a number.
- Use `layers` (each from its own dataset) for forecasts, unusual periods, or marked
  dates on a chart; align a forecast's first row with the chart's last date.
- For scatter quadrants, set `reference_lines` and `sections`.
- For live commentary, add a `dynamic_summary` component referencing real data
  component IDs (or `"section"` / `"app"`), with a short prompt and refresh cadence.
  Explain that the fast model reads a sample under the viewer's permissions and counts
  toward monthly AI usage. Never put secrets or private values in the prompt.

## Quality checklist

- **Lead with what matters:** overview = KPI row (3×4 or 4×3) → full-width primary
  trend → paired secondary charts (6×6, equal height) → full-width detail table. Single
  question = KPI beside wider trend (4+8). Work queue = table first. Omit filler tiles.
- **Clear sections:** add a `section` divider only where the question changes, placed
  above its tiles. Never put a heading over the opening KPI row.
- **Right chart for the question:** lines for continuous trends, bars from zero for
  comparisons/rankings (sorted by value), stacked bars only for mutually exclusive
  parts of one total (`percent: true` for shares), scatter for paired numeric measures,
  tables for exact values or long labels.
- **Readable labels and honest comparisons:** turn raw field names into plain titles
  with `labels`; omit fixed date ranges from titles when a filter can change them. Keep
  actuals solid, dash comparisons/forecasts (`strokes`), and keep series colors
  consistent across charts.

## Minimal example

Replace `MEASURE` and `TIME_DIMENSION` with fields from `discover`:

```json
{
  "app": "the-app-id",
  "ops": [
    {
      "op": "input.add",
      "name": "range",
      "input": {
        "type": "date_range",
        "label": "Dates",
        "default": { "operator": "in_last", "count": 8, "unit": "week", "completed": true }
      }
    },
    {
      "op": "dataset.add",
      "name": "total",
      "dataset": {
        "measures": ["MEASURE"],
        "timeDimension": { "dimension": "TIME_DIMENSION", "dateRange": "$range" }
      }
    },
    {
      "op": "dataset.add",
      "name": "weekly",
      "dataset": {
        "measures": ["MEASURE"],
        "timeDimension": { "dimension": "TIME_DIMENSION", "granularity": "week", "dateRange": "$range" }
      }
    },
    {
      "op": "component.add",
      "at": { "x": 0, "y": 0, "w": 4, "h": 14 },
      "component": { "id": "headline", "type": "kpi", "title": "Purchases", "dataset": "total", "field": "MEASURE" }
    },
    {
      "op": "component.add",
      "at": { "x": 4, "y": 0, "w": 8, "h": 14 },
      "component": { "id": "trend", "type": "line", "title": "Weekly purchases", "dataset": "weekly", "x": "TIME_DIMENSION", "y": ["MEASURE"], "labels": { "MEASURE": "Purchases" } }
    }
  ]
}
```
