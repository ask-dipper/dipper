---
description: Keep a chat answer as an analysis, build one, or make a step a metric or a saved function.
for: analysts
commands: [app.create, app.edit, analysis.run, dataset.run, metric.draft, function.draft]
---

An analysis is text, and steps that each run a query or some Python over the steps above. It is for questions no cube can answer, and for work worth rerunning. When cubes answer the
whole question and others will rely on it, offer a dashboard instead (`guide.get` with name
build-a-dashboard).

## Keep an answer

1. Take the question and the method from this chat: the queries, scripts and functions behind the
   last answer. Keep only the steps the answer rests on. Don't ask what to keep.
2. Create it with `app.create` and `analysis: true`. Its title is the question, such as "Do late
   deliveries cost us repeat orders?" It opens beside the chat.
3. Add everything with one `app.edit`, in reading order: a markdown component with the answer in a
   sentence or two, then a dataset for each step and the component that shows it, then a markdown
   component with what the analysis doesn't show.
4. Run it with `analysis.run` and `draft: true`. It names the step that fails. Fix that step and run
   it again.
5. Read each step's rows with `dataset.run` and `draft: true`. If they differ from the answer in the
   chat, find out why and correct the text before you say it is done.

## Steps

Each step is a dataset, named in lowercase words joined by underscores for what it holds, such as
`first_orders`. A step reads only the steps above it, by their names. To put one above a step
already there, name that step under `before` in `dataset.add`.

- **Metrics:** measures and dimensions from a cube, as in any app. Use these first: they are the only
  governed numbers in an analysis. An analysis has no inputs, so write dates out, such as
  `dateRange: "last 90 days"`.
- **SQL on warehouse tables:** `source: warehouse` and `sql`, one SELECT with each table named in
  full, as for `warehouse.query`. Try it there first. Give each column a plain lowercase name with
  `AS`, since a chart can't name one with spaces. Cast a time with a zone to a plain timestamp. It
  returns up to 10,000 rows, so group in the SQL. Leave out personal data the question doesn't need.
- **SQL on the steps above:** `source: derived` and `sql`, in DuckDB, with step names as tables.
- **Python:** `source: python`, `code` with one function named `run`, and `tables`, which gives each
  argument the step it reads. Each is a pandas DataFrame, and `run` returns one. Use a saved function
  (`source: function`) when one fits.

A step with no component shows its rows as a table, so add a component only for a chart or a number.

## Make a step a metric or a function

Read the step and those above it with `app.draft.get`, or `app.get` once it is published. The rest is
the usual draft, which the person approves before you publish it.

Only a developer publishes a metric, and only a developer adds a cube. For an editor with the warehouse
scope, draft and preview the metric, then say that a developer publishes it from the Metrics page. When
no cube has the rows, say what the cube would need, so they can ask a developer. An editor drafts a
function too, and a developer or an admin publishes it.

- **A metric**, from SQL. Look with `discover` for one that already counts this, and offer it instead
  of a twin. When a cube already has the step's rows, one for each thing counted, use `metric.draft`
  on it. When none does, follow the guide build-a-cube. The metric is the calculation alone: leave out
  the step's dates and groups, which whoever asks picks. A filter that decides what counts stays in.
- **A function**, from Python. Use `function.draft` with the step's `code` in the shape of a built-in,
  read with `function.get`: a docstring, a type on every argument, and column names passed as
  arguments. Try it with `function.run` and `draft: true`.

Before you ask to publish, compare: ask the draft for the step's dates and groups, with `draft.query`
for a metric, and give both numbers. If they differ, say why, or fix the draft.

Once it is published, offer to have the step use it, in one `app.edit`. A metric's column has another
name, such as `orders.count`, so first change the components and steps that read the old one. Then
use `dataset.update` on the step, with the new fields, and null for each old one, such as `source`,
`sql` and `shared`. Then run it.

## Share it

Publish with `app.publish` once every step has run, and choose who sees it with `app.set`, only when
the person asks. Others see the rows your last run returned. They don't see the code, and can't run
it. Every column of a step that isn't metrics shows them `[hidden]` until the step names it in
`shared`, such as `shared: ["reason", "returns"]` in `dataset.update`. Share the columns the text and
charts use, never names, emails, addresses or anything else about one customer, and tell the person
which ones you shared. To refresh a published analysis for everyone, use `analysis.run` without
`draft`.

## What to say

Say that numbers from warehouse tables or Python aren't governed. Only its owner sees a draft. Steps run only when someone runs them, so say when the rows
are from if they matter. If a number should be used elsewhere, offer to make its step a metric.
