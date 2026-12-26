---
description: Design, draft and verify a dashboard, report or chart app.
for: editors
commands: [app.create, app.edit, app.check]
---

Start with the decision the reader needs to make. For a live grid with formulas or
editable assumptions, use `guide.get` with name build-a-spreadsheet instead. Don't
create a second app to make a small change to an existing one.

1. Start from what the person asked to see. If they already named the numbers or the question,
   ask nothing and go on. If not, ask what they want to see or track. Ask one question at a
   time, and stop asking once you know enough to start. Don't ask who the app is for: it starts
   as a private draft, and sharing comes at the end.
2. Check that a similar app doesn't already exist with `app.list`. If one does, offer to open it
   or change it instead.
3. Find the metrics and dimensions that answer it with `discover`. Use only what it
   returns. If part of it needs data Dipper doesn't have, say so and leave it out.
4. Propose the app in a few lines: its title and each part with the question it
   answers. Use the quality checklist below to choose the layout and charts. Lead with the
   number that matters most. Ask whether to go ahead.
5. Before you run a command for the first time, read its input: run `command.describe` with
   { "name": "app.edit" }, substituting the command's name. For component.add or component.update, include op, type and optionally field to look up a setting before editing. `command.list` with
   { "group": "app" } lists the app commands. Use each command's own tool when it has one.
   For other commands use run_command in Dipper chat, or run_read_command or run_write_command
   in an external assistant, according to the command's effect. This workflow needs permission to
   make changes. If the connection only reads, ask the person to continue in Dipper chat or
   reconnect with permission to make changes before drafting.
6. Create the draft with `app.create`: { "app": "the-app-id", "title": "The app's title" }. The
   id is lowercase words joined by hyphens. The app starts with no components, in a draft only
   its owner and admins see.
7. Add everything with one `app.edit`, its ops in order: inputs first, then the datasets that
   read them, then the components that read those. For one change, give it a list with one op.
   Without at,
   a tile takes the first free place at its usual size: 4 columns by 8 rows for a plain KPI,
   12 by 22 for a chart or table. For a custom row, set at on each component.add op,
   alongside component. Count columns and rows from zero. Left at their usual size, charts
   stack at full width: set at to pair them as the checklist's layout rows describe. Before designing a driver tree,
   use `guide.get` with name build-a-driver-tree. For numbers only Python can work out, such as a
   forecast, use a saved function's rows as a dataset, when `function.run` is available: describe
   dataset.add with source function, and set its `how`. Draft the function with `function.draft` first if none fits.
   Its author sees the app's draft work, and a developer or an admin publishes the function before
   the app. Call what it shows an estimate, never a reported figure. For filter connections or segment
   controls use name work-with-filters.
8. Read what came back. Each change returns check, with each component's state. Fix a failed
   component with a component.update op, or take the change back with `app.draft.undo`, and
   check again with `app.check`: { "app": "the-app-id", "draft": true }. Review each component's
   warnings. Fix raw labels, excessive precision and inconsistent formats. If a table heading
   is cut off, shorten the label or widen the column. Keep widths the person asked for.
   Fix layout warnings on tiles you placed: stacked full-width charts, uneven neighbours
   and a heading with nothing under it. Keep a layout the person asked for or arranged by
   hand, and say what you left. Verify missing units
   against the metric or SQL before setting formats: a ratio isn't always a percent. Keep deliberate
   differences the person requested. Read the draft with
   `app.draft.get`: { "app": "the-app-id" }. Its problems must be empty, and keep its version.
   If `cubeDrafts` is present, the preview includes unpublished changes. Tell the person which
   drafts it uses and which it skipped. Check both drafts together. Publish only with approval,
   starting with any cube changes the app needs, then check the app again.
   Before reporting a match, check the draft itself. A preview opening or branches adding up
   isn't enough. Give `app.check` draft: true, the same inputs and expected values from an
   independent calculation, such as [{"component":"headline","current":60,"comparison":45}].
   Name a visible driver with node. Check dates, time zone, filters and comparison, and use
   unrounded numbers. For other charts read the bound fields with `dataset.run` on the draft.
   Report both sides of a mismatch. Fix it only when authorized and recheck the changed draft.
   Say what remains unverified if a value isn't available. Never publish to verify.
9. Review the draft against the quality checklist. Fix any misses and repeat step 8 after edits.
   Show the person the draft and explain who can see it. For a visual review before publishing,
   take and inspect a picture of the draft with `view.screenshot`:
   { "app": "the-app-id", "draft": true }. If it can't be captured, ask them to paste a
   screenshot of the draft. Never publish just to take a screenshot. Publish only when they ask.
10. Publish with `app.publish`: { "app": "the-app-id", "version": 3 }, with the version you read.
    In Dipper chat, Dipper asks the person first, so end your turn. If they allow it, Dipper
    runs the call once and their answer arrives with its result: don't run it again. In an external
    assistant, use its confirmation and report the tool's result. If the person declines, stop.
    If publish fails, fix what it names, read the draft's version again, and ask again.
11. Open the published app with `view.open`: { "page": "app", "app": "the-app-id" }. Outside
    Dipper chat, give the person the returned link instead of saying the app opened. It is still
    seen only by its owner and admins.
12. Before finishing in Dipper chat, take and inspect a screenshot of the published app with
    `view.screenshot`: { "app": "the-app-id" }. Pass inputs only if the page context's app id
    matches the published app. Otherwise omit inputs to use the new app's defaults.
    Review the whole page against the checklist. Look for clipped labels, crowded legends,
    missing lines, empty tiles and gaps between rows. If you spot a problem, explain it and
    offer a draft fix. Check the screenshot again after any approved republish. If you can't
    capture or read the image, say what remains unchecked.
13. In Dipper chat and external assistants, once the person is happy with the result, offer
    to share the app with `app.set`.

## Check that the numbers mean the same thing

- Check that the date basis, currency, units and level of detail agree across tiles.
  Don't compare a partial month to a full month without saying so. If the data stops
  yesterday, distinguish the latest complete day from today's partial result.
- Test a shared filter with a value that changes the results. Read `app.filters` on
  the draft and identify the cards it leaves unchanged. Don't assume every dataset
  accepts the same field. A missing value is not a zero.
- When a target, a limit or a threshold is in the data, read it from there: a KPI's compare, a
  reference line's or a highlight's value, and an axis end take { dataset, field }. Type a number
  only when nothing holds it.
- To sort a scatter plot's points into groups a person can act on, such as a 2x2, set its
  reference_lines and name the sections they make with sections. A median on each axis compares
  each point with all the others. To compare it with ones like it, such as products of its age,
  work out that gap in the dataset and draw a line at 0.
- To show a forecast with its range, unusual periods, or dates such as stockouts on a chart, add
  the chart's layers, each from its own dataset, rather than a second chart. A forecast's first
  row is the chart's last date, so the two lines meet.
- If a metric is missing, explain what's unavailable rather than silently substituting
  another definition. Building a new data source is a separate decision.

## Dynamic summaries

For commentary that stays current, add a dynamic_summary component with a short
prompt in the person's words, not a Markdown note with today's numbers. For example:

    {"id":"highlights","type":"dynamic_summary","prompt":"Compare the headline numbers with the previous period. Flag one change to check.","context":["headline","trend"],"refresh":{"kind":"weekly","weekday":1,"time":"08:00"}}

Use real data component ids from the app, or set context to "section" or "app"
(the default). Notes and summaries are never sources. Leave filters live unless
asked to pin input values in fixed. Set screenshots to true only if wanted.

Default refresh follows data freshness. Other kinds are manual, daily with a
workspace time, weekly with weekday 0 (Sunday) to 6, or interval with every
and unit (hours or days, with a time for days). Use HH:mm.
Explain that the fast model reads a sample, uses the viewer's permissions, and
counts toward monthly AI use. Checks validate the settings, not the generated
answer. Have the person review the draft in the app. Never insert secrets or
private values into the prompt; app readers see it.

## App quality checklist

- **Can the reader see what matters first?** For an overview, start with a row of key numbers
  (KPIs), then two large charts showing the trend and its breakdown, then a full-width detail
  table. For a single question, try one KPI beside a wider trend. For a work queue, lead with
  the table of items needing action. Omit tiles that don't help the decision.
- **Is each section easy to find?** When the question changes, add a section component with
  a short heading like “Revenue by channel”. It draws a full-width divider. Keep related tiles
  together and skip the divider when the whole app answers one question. Place a heading
  above the tiles it names, never under them: add its op before theirs, or set at. Don't head
  the opening row of KPIs: “Headline KPIs” over four numbers says nothing. A heading and a
  title must name what the tile shows. A chart of ad spend alone isn't “Revenue and ad spend”.
- **Does each row use the space well?** Aim for 12 columns: three KPIs at 4 each, four at 3,
  two equal charts at 6 each, or an 8-column trend beside a 4-column ranking. Align tops and
  heights. Widen a crowded chart rather than adding a filler tile or squeezing its labels.
  Give the main trend the full width, then pair the secondary charts beneath it at 6 columns
  and the same h. Don't stack three full-width charts: a week of daily points doesn't need
  12 columns each. A narrow window stacks a pair by itself, so don't lay out for a phone.
- **Does the page fit a glance?** A founder's brief, for example: four KPIs at 3 columns each
  in the top row; daily revenue and gross profit together on one full-width line chart;
  platform spend and customer mix side by side at 6 columns and equal height; then product
  changes as a full-width table. No heading over the KPIs, and one only where the question
  changes. A reader should reach the last chart without scrolling past filler.
- **Does the chart fit the question?** For a difficult choice read `guide.get` with
  name choose-a-visualisation. Use a line for change over time, bars from zero for
  comparing categories or discrete totals, and a table for exact values. Sort rankings by
  value but keep dates in order. Stack only parts that add to a total; use percent: true
  for shares. Use scatter to see how two numeric measures vary together.
- **Can someone read every label without knowing the data model?** Use short, specific titles
  and check legends, axes and table headings. Keep friendly model names; use labels to turn
  fields like net_revenue into “Net revenue”. Keep units clear and number formats consistent.
  Don't put a fixed date range in a title when a filter can change it.
- **Is the comparison clear without color?** Keep actuals solid. Line and area charts already
  dash the comparison period. For a separate forecast or baseline line, use strokes keyed
  by series, for example {"FORECAST_FIELD":"dashed"}, and name it “Forecast” in labels.
  Compare like units and periods, and keep each series' color consistent across charts.

## Examples

For a Sankey, look up `app.edit` help for the Sankey component. Its basket example expects a complete order-lines dataset with buyer, order_id, ordered_at, product and color columns, for people observed for 90 days after their first basket. Count distinct colors per basket, not units purchased. A customer can contribute several pairs. Use bars for straight funnels and filter the underlying customer journeys before aggregating a whole path.

A minimal app: purchases beside their weekly trend, defaulting to the last 8 complete weeks.
Replace MEASURE and TIME_DIMENSION with the fields from `discover`. If you use a different
measure, change “Purchases” in the titles and labels to match:

    { "app": "the-app-id", "ops": [
      { "op": "input.add", "name": "range", "input": { "type": "date_range", "label": "Dates",
        "default": { "operator": "in_last", "count": 8, "unit": "week", "completed": true } } },
      { "op": "dataset.add", "name": "total", "dataset": { "measures": ["MEASURE"],
        "timeDimension": { "dimension": "TIME_DIMENSION", "dateRange": "$range" } } },
      { "op": "dataset.add", "name": "weekly", "dataset": { "measures": ["MEASURE"],
        "timeDimension": { "dimension": "TIME_DIMENSION", "granularity": "week",
          "dateRange": "$range" } } },
      { "op": "component.add", "at": { "x": 0, "y": 0, "w": 4, "h": 14 },
        "component": { "id": "headline", "type": "kpi", "title": "Purchases",
          "dataset": "total", "field": "MEASURE" } },
      { "op": "component.add", "at": { "x": 4, "y": 0, "w": 8, "h": 14 },
        "component": { "id": "trend", "type": "line", "title": "Weekly purchases",
          "dataset": "weekly", "x": "TIME_DIMENSION", "y": ["MEASURE"],
          "labels": { "MEASURE": "Purchases" } } }
    ] }
