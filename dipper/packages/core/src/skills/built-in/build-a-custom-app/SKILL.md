---
name: build-a-custom-app
description: Design, build, test, and visually review a custom React app with Dipper tokens. Use when the interaction itself needs custom code or operational tables.
---

Use a custom app when the interaction needs custom code: sliders, scenario simulators,
visual segment builders, CRMs with team notes, custom charts, or bespoke tools. Keep
standard reports as dashboards (`build-a-dashboard`), formula models as spreadsheets
(`build-a-spreadsheet`), and presentations as slide decks (`build-a-deck`).

For the full `@dipper/sdk` reference, call `docs.get` with `{ "name": "custom-code-sdk" }`.
For allowed npm packages, call `docs.get` with `{ "name": "custom-code-packages" }`.

## Workflow

1. **Frame the screen first.** Define in one line each: the primary question/job, the
   3–6 key numbers or records, required interactions, and the smallest set of
   `datasets`, `tables`, `functions`, and `actions` needed in `capabilities`.
2. **Verify data before coding.** Discover real Cube members with `discover`; never
   guess field names. Reuse existing metrics when possible.
3. **Use Dipper's visual system by default.** Injected `--theme-*` tokens (and Tailwind
   classes like `bg-card`, `text-good`) automatically follow light/dark mode and accent
   presets.
4. **Organize into focused files.** Keep `src/App.tsx` thin and split charts, KPIs,
   tables, and controls under `src/`. Wrap independent data panels in error boundaries.
5. **Create/edit and inspect screenshots.** Use `app.create` with `kind: custom` for a new private
   draft and `app.custom.edit` to iterate (prefer `patches` for targeted edits on large
   files, and `app.custom.get` with `paths` to read specific files). For fixed/rolling
   windows without a date picker, set `timeDimension.dateRange` directly (e.g.
   `"last 12 months"`). Inspect the screenshot returned with each write (or call
   `view.screenshot` with `draft: true`) against the checklist below. Picture each dialog,
   menu and tab too, by passing `view.screenshot` the `steps` that open it, such as
   `[{ "click": "Open card" }]`. Never change the code to open one on load. If screenshots are
   unavailable, share the draft link, ask for a screenshot, and never claim visual review.
6. **Test calculations and controls.** Add unit tests under `tests/*.test.ts` and
   interaction checks with `app.custom.interact`. Run `app.custom.test` after each edit
   (publishing requires a run on that exact version).
7. **Check before publishing.** Run `app.custom.check` with `draft: true` (if
   `notCompiled`, say the code is unchecked). Summarize new capabilities, table schema
   changes, and test/check results; publish with `draft.publish` and the reviewed version
   only when asked. Publishing or discarding a draft deletes the records and preferences
   saved in its previews, for good. When the app has tables, say so before either, and
   suggest entering real records only once the app is published.

## Testing calculations and interactions

Move calculations and edge cases into `src/` modules and test with `@dipper/app-test`
(isolated, no data/network, 5s per test / 15s per file):

```ts
import { expect, test } from "@dipper/app-test";
import { net } from "../src/margin.ts";

test("takes the discount off", () => {
  expect(net(100, 10)).toBe(90);
});
```

Use `app.custom.interact` to reproduce bugs before editing and verify primary controls
afterward (1–12 steps per fresh browser session; use `type="button"` click handlers since
native form submit is blocked):

```json
{
  "app": "count-lab",
  "draft": true,
  "steps": [
    { "fill": "From", "value": "2025-03-01" },
    { "fill": "Through", "value": "2025-03-07" },
    {
      "click": "Update",
      "expect": {
        "query": {
          "measure": "orders.count",
          "time": { "dimension": "orders.ordered_at", "dateRange": ["2025-03-01", "2025-03-07"] }
        },
        "text": "Mar 1–7, 2025",
        "changed": true
      }
    }
  ]
}
```

- On a draft, test saving too: records and preferences go to a throwaway copy of the preview
  data. Add a record, then `expect` its text. A published app only reads here.
- Test drag and drop with `{ "drag": "Card title", "to": "Done" }`. Give each drop area an
  `aria-label`, so `to` finds the area and not just its heading.
- Assert the **effect** (`text`, `changed`, `dataset`, `query`), not just the click.
- Save regression checks as `{"steps":[...]}` in `tests/<name>.interaction.json` using
  made-up inputs (never personal data or credentials) and replay via `test: "tests/..."`.
- `app.custom.test` runs all files under `tests/` on the draft:
  - `failed` (`live: false`) blocks publishing—fix the app, never weaken checks.
  - `failed` (`live: true`) or `unavailable`: explain what happened; publish with
    `acknowledge` only after the person agrees.

## Capabilities and sandbox rules

Declare only needed `capabilities`: `datasets`/`queries`, `preferences` (`dipper.preferences`),
shared operational `tables/<name>.yaml` (keyed by stable IDs; never duplicate governed
tables or mix `pii` reads with shared tables on apps shared with non-`pii` users),
on-demand Python `functions/<name>.py` (label results **Custom calculation**), and
allowlisted `actions` (`app.create`, `routine.create`, `dbt.draft`,
`metric.draft`—confirmed outside the app).

For a file the person takes elsewhere, use `dipper.download({ name, rows })`: a CSV or plain text
file in any layout, headings included. Match a format they already use from a file they attach.
Never use a link, a Blob or a data address, which the frame blocks.

Import `{ dipper }` from `"@dipper/sdk"` and `@dipper/kit` or
approved packages from `custom-code-packages`. No unapproved packages, no font or file
loaded from the web in code (CSS `@import`/`url()`; see `fonts` below), no `fetch`/`WebSocket`/`EventSource`, no `localStorage`,
`document.cookie`, `window.parent`, or `eval`.

## Visual design tokens and states

- **Tokens:** for every exact name and its light and dark values, read "Design tokens" in
  `docs.get` `custom-code-sdk`. In short: surfaces (`--theme-page`, `--theme-card`, `--theme-popover`, `--theme-hover`,
  `--theme-selected`, `--theme-sunken`), text (`--theme-text`, `-2`, `-3`), borders
  (`--theme-border-faint`, `--theme-border`, `-strong`), actions (`--theme-primary`,
  `--theme-accent`—never in charts or KPI tiles), status (`--theme-good`, `-bad`,
  `-warning`, `-info`, `-neutral` + `-bg`), series (`--theme-series-1..8`, `-other`,
  `--theme-prior`, `--theme-chart-grid`), radii/shadows, and `--theme-font` /
  `--theme-size-*` (`display`, `headline`, `title`, `lead`, `body`, `label`, `caption`, `badge`).
- **Custom themes:** if requested, override `--theme-*` in `src/theme.css` with complete
  `:root` and `.dark` blocks.
- **Custom fonts:** list them in `fonts` on `app.create` or `app.custom.edit`, then name the
  family in CSS with a system fallback. A font that can't be fetched falls back without an
  error, so look at the screenshot. See "Custom fonts" in `custom-code-sdk`.
- **Layout & data honesty:** title/controls → KPIs → primary view → breakdowns. No nested
  cards, at most one filled `--theme-primary` button per view, `tabular-nums` and
  right-aligned numbers, `—` for missing values (never fake `0`), units + period +
  baseline on every KPI, flip good/bad for lower-is-better metrics, and never rely on
  color alone.
- **Required states:** every data panel must cleanly handle **loading** (keep headers
  mounted), **empty** (explain why + next action), **error** (inline message + retry),
  and **stale/partial** (freshness note). Show pending states on table/function/action
  writes.

## Screenshot review checklist

Before finishing, verify on the draft screenshot:
1. **Hierarchy:** primary answer and controls land first; balanced spacing.
2. **Honesty:** KPIs show units, period, baseline, and tabular alignment; charts start at 0.
3. **Tokens & contrast:** `--theme-*` tokens used cleanly, legible contrast, no `--theme-accent` in charts/KPIs.
4. **No clutter:** zero clipped labels, overlapping elements, or nested card boxes.
5. **States:** loading, empty, error, and interactive controls read clearly.
