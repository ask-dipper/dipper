---
description: Write or restructure a document app that mixes prose with live charts, tables and KPIs.
for: editors
commands: [app.create, app.copy, app.set, app.edit, app.draft.get, app.check]
---

A document app is an `app.yaml` with ordered `document.blocks` and an empty
`layout: []`. Use one for a business review or written analysis that people read or
present. For a grid of tiles to scan, use `guide.get` with name build-a-dashboard.
For formulas and editable assumptions, use build-a-spreadsheet. Check `app.list`
before creating a duplicate.

## Start from the right version

- New: `app.create` with document: true starts a private draft with no blocks. Write
  the opening with document.block.add.
- Existing: read the open draft with `app.draft.get`, or `app.get` when there is none.
  Note each block's id and order before changing anything.
- Repeated, such as next month's business review: copy the latest one with `app.copy`,
  which keeps its folder, then update its dates and prose. The copy is shared with
  nobody, so once it is published, offer to share it as the last one was. If the last
  one is in no folder, offer to put both in one with `app.set` and folder.
- Find metrics and dimensions with `discover`. Reuse the app's datasets and inputs
  before adding new ones.
- Describe an op with `command.describe` (name app.edit and op, such as
  document.block.add) before first use.

## Edit blocks, not a grid

Send every change through `app.edit`. A document has no grid, so component.add,
layout.move and layout.resize don't apply.

- document.block.add inserts a block at a zero-based position, or appends it when
  position is omitted. Give each block a stable, unique id.
- document.block.update changes a block's fields with set, such as text, aside or its
  component. Null removes an optional field.
- document.block.move moves a block to another position.
- document.block.remove removes a block by id.
- document.block.replace swaps the whole list, and only if the block ids still match
  expected in order. Use it for a restructure, not a small edit. The ids don't show
  that someone reworded a block, so also send `app.edit` the version you read from
  the draft, or 0 when the app had none. On a conflict, read the draft again and
  rebuild the replacement from it.
- dataset.\*, input.\* and component.update (by component id) work as they do on a
  grid app.

Block types are text (Markdown prose), heading (level 1 to 3, which builds the outline
and the slides in Present), bullet, numbered, divider and component. A component block
holds a chart, table or KPI bound to the app's datasets, with no at. Its optional aside
is commentary shown beside it. A driver_tree can't go inside a document: build a
standalone tree with build-a-driver-tree instead.

## Put live numbers in prose

Text, bullet and numbered blocks, and a component's aside, can embed a governed metric
with `{{metric:<dataset>:<measure>}}`. The dataset must exist in the app's datasets and
return that measure. The value formats itself, follows the document's filters and
respects each reader's access. Prefer a token to a typed number, which goes stale.

## Honor the place the person chose

When page context names a document target, work only there:

- With a position, insert at that position. When replace is true the block there is an
  empty paragraph: replace it instead of inserting beside it.
- With a block or component id, change only that block or component.
- Leave every other block as it is. Ask when the target is missing or ambiguous.

## Scenarios and forecasts

For an interactive scenario, such as growth and retention or a target calculator:

1. Add typed inputs with input.\* ops: number, select or date_range, each with a
   sensible default.
2. Add a derived SQL dataset that reads those `$inputs`.
3. Present the result in a KPI, chart or table block, with a sentence saying what the
   inputs change.

## Check and report

Each `app.edit` returns check with each component's state. Fix a failed component, or
take the change back with `app.draft.undo`, before answering.

- For a KPI, run `app.check` with draft: true, the same inputs and expected values
  from an independent `query.run`.
- `app.check` doesn't compare a chart, a table or a metric token. For those, read the
  bound fields with `dataset.run` on the draft and compare them with the independent
  calculation.

Say which blocks you added or changed and what remains unverified. Publish only the
reviewed version, and only when asked.
