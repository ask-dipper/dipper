---
name: build-app
description: Draft a new app with the person, starting from who it is for and the decisions it supports, then check it, and publish and open it when they ask. Use when someone asks to build, make, or set up an app, a dashboard, or a report.
---

1. Ask who the app is for: a person, a team, or everyone. Then ask what decisions it should help
   them make, and how often they will open it. Ask one question at a time, and stop asking once
   you know enough to start.
2. Check that a similar app doesn't already exist with `app.list`. If one does, offer to open it
   or change it instead.
3. Find the metrics and dimensions that answer those decisions with `discover`. Use only what it
   returns. If a decision needs data Dipper doesn't have, say so and leave it out.
4. Propose the app in a few lines: its title, who sees it, and each part with the question it
   answers. Lead with the number the decision turns on. Ask whether to go ahead.
5. Before you run a command for the first time, read its input: run `command.describe` with
   { "name": "app.edit" }, substituting the command's name. For component.add or component.update, include op, type and optionally field to look up a setting before editing. `command.list` with
   { "group": "app" } lists the app commands. Use each command's own tool when it has one.
   For other commands use run_command in Dipper chat, or run_read_command or run_write_command
   in an external assistant, according to the command's effect. This skill needs permission to
   make changes. If the connection only reads, ask the person to continue in Dipper chat or
   reconnect with permission to make changes before drafting.
6. Create the draft with `app.create`: { "app": "the-app-id", "title": "The app's title" }. The
   id is lowercase words joined by hyphens. The app starts with no components, in a draft only
   its owner and admins see.
7. Add everything with one `app.edit`, its ops in order: inputs first, then the datasets that
   read them, then the components that read those. For one change, give it a list with one op.
   For a sketch that appears one tile at a time, send one `app.edit` call per tile. Leave out each
   component's at, and it takes
   the first free place at its kind's usual size, which always passes the layout check: a KPI is
   4 columns wide and 8 rows high, so three fill a row, and a chart or table fills the 12 columns
   and is 22 rows high. Give at only to place components side by side on purpose, and never
   smaller than a KPI's 2 wide and 8 high, a chart's, table's, or scatter's 3 wide and 12 high,
   or a markdown's 2 wide and 4 high.
8. Read what came back. Each change returns check, with each component's state. Fix a failed
   component with a component.update op, or take the change back with `app.draft.undo`, and
   check again with `app.check`: { "app": "the-app-id", "draft": true }. Then read the draft with
   `app.draft.get`: { "app": "the-app-id" }. Its problems must be empty, and keep its version.
9. Show the person the draft, and tell them it stays a draft, seen by no one else, until it is
   published. Publish only when they ask.
10. Publish with `app.publish`: { "app": "the-app-id", "version": 3 }, with the version you read.
    In Dipper chat, Dipper asks the person first, so end your turn. If they allow it, Dipper
    runs the call once and their answer arrives with its result: don't run it again. In an external
    assistant, use its confirmation and report the tool's result. If the person declines, stop.
    If publish fails, fix what it names, read the draft's version again, and ask again.
11. Open the published app with `view.open`: { "page": "app", "app": "the-app-id" }. Outside
    Dipper chat, give the person the returned link instead of saying the app opened. It is still
    seen only by its owner and admins: offer to share it with `app.set`.

For a Sankey, look up `app.edit` help for the Sankey component. Its basket example expects a complete order-lines dataset with buyer, order_id, ordered_at, product and color columns, for people observed for 90 days after their first basket. Count distinct colors per basket, not units purchased. A customer can contribute several pairs. Use bars for straight funnels and filter the underlying customer journeys before aggregating a whole path.

A minimal app, one number and its trend over the last 8 weeks. Put a measure and a time
dimension that `discover` returned in place of MEASURE and TIME_DIMENSION:

    { "app": "the-app-id", "ops": [
      { "op": "input.add", "name": "range", "input": { "type": "date_range", "label": "Dates",
        "default": { "operator": "in_last", "count": 8, "unit": "week", "completed": true } } },
      { "op": "dataset.add", "name": "total", "dataset": { "measures": ["MEASURE"],
        "timeDimension": { "dimension": "TIME_DIMENSION", "dateRange": "$range" } } },
      { "op": "dataset.add", "name": "weekly", "dataset": { "measures": ["MEASURE"],
        "timeDimension": { "dimension": "TIME_DIMENSION", "granularity": "week",
          "dateRange": "$range" } } },
      { "op": "component.add", "component": { "id": "headline", "type": "kpi",
        "title": "Last 8 weeks", "dataset": "total", "field": "MEASURE" } },
      { "op": "component.add", "component": { "id": "trend", "type": "line",
        "title": "By week", "dataset": "weekly", "x": "TIME_DIMENSION", "y": ["MEASURE"] } }
    ] }
