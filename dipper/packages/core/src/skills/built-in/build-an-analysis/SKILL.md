---
name: build-an-analysis
description: Keep a chat answer as an analysis, build one, or promote a step into a metric or saved function. Use for custom SQL/Python work worth rerunning.
---

An analysis is text plus steps that each run a query or Python over the steps above.
Use it for questions no cube can answer and for work worth rerunning. When cubes
answer the whole question and others will rely on it, offer a dashboard instead
(load `build-a-dashboard` with `skill.get`).

## Keep an answer

1. Take the question and method from this chat: the queries, scripts, and functions
   behind the last answer. Keep only the steps the answer rests on; don't ask what to keep.
2. Create it with `app.create` and `analysis: true`. Its title is the question (for
   example, "Do late deliveries cost us repeat orders?"). It opens beside the chat.
3. Add everything in one `app.edit`, in reading order: a markdown component with the
   answer in a sentence or two, then a dataset for each step and the component that
   shows it, then a markdown component with what the analysis doesn't show.
4. Run it with `analysis.run` and `draft: true`. Fix any failing step and run again.
5. Read each step's rows with `dataset.run` and `draft: true`. If they differ from the
   chat answer, find out why and correct the text before finishing.

## Steps

Name each step dataset in lowercase words joined by underscores (such as `first_orders`).
A step reads only steps above it, by name. Use `before` in `dataset.add` to insert above
an existing step.

- **Metrics:** measures and dimensions from a cube, as in any app. Use these first—they
  are the only governed numbers. Analyses have no inputs, so write dates out
  (e.g. `dateRange: "last 90 days"`).
- **SQL on warehouse tables:** `source: warehouse` and `sql`, one SELECT with full table
  names (test in `warehouse.query` first). Alias columns to plain lowercase names without
  spaces; cast zoned timestamps to plain timestamps. Group in SQL (10,000-row cap) and
  omit unneeded personal data.
- **SQL on steps above:** `source: derived` and `sql` in DuckDB, using step names as tables.
- **Python:** `source: python`, `code` defining one `run` function, and `tables` mapping
  each argument to the step DataFrame it reads. Use a saved function (`source: function`)
  when one fits.

A step without a component renders as a table; add a component only for a chart or KPI.

## Make a step a metric or a function

Read the step and upstream steps with `app.draft.get` (or `app.get` once published).
Only a developer publishes a metric or adds a cube; an editor with the `warehouse` scope
drafts and previews the metric, then tells the person a developer publishes it from the
Metrics page. An editor can draft a function too, and a developer or admin publishes it.

- **A metric (from SQL):** Check `discover` first so you don't create a twin. If a cube
  already has the step's grain, use `metric.draft` on it; otherwise load `build-a-cube`
  with `skill.get`. Keep only the calculation and row-inclusion filter—omit dates and
  groupings that callers pick.
- **A function (from Python):** Draft with `function.draft` matching a built-in's shape
  (read one with `function.get`: docstring, typed arguments, column names as arguments).
  Test with `function.run` and `draft: true`.

Before asking to publish, compare the draft against the step for the same dates and
groups (using `draft.query` for a metric) and report both numbers. After publishing,
offer to switch the step to it in one `app.edit`: update downstream components/steps
for the new column name first, then `dataset.update` the step (clearing `source`, `sql`,
and `shared` with `null`), and rerun.

## Share and report

Publish with `app.publish` once every step has run, and set audience with `app.set`
only when asked. Readers see the last run's rows, not code, and cannot run it. Non-metric
columns appear as `[hidden]` until listed in `shared` via `dataset.update`—share only
columns used by the text and charts, never personal details, and tell the person which
columns you shared. Refresh a published analysis for everyone with `analysis.run`
without `draft`.

Always note that warehouse SQL and Python numbers aren't governed, drafts are private to
their owner, and steps only refresh when run.
