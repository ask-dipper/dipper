---
description: Keep a chat answer as a notebook, or build one, over cubes, warehouse tables and Python.
for: developers
commands: [app.create, app.edit, notebook.run, dataset.run]
---

A notebook holds an analysis: text, and steps that each run a query or some Python over the steps
above. It is for questions no cube can answer, and for work worth rerunning. When cubes answer the
whole question and others will rely on it, offer a dashboard instead (`guide.get` with name
build-a-dashboard).

## Keep an answer

1. Take the question and the method from this chat: the queries, scripts and functions behind the
   last answer. Keep only the steps the answer rests on. Don't ask what to keep.
2. Create it with `app.create` and `notebook: true`. Its title is the question, such as "Do late
   deliveries cost us repeat orders?" It opens beside the chat.
3. Add everything with one `app.edit`, in reading order: a markdown component with the answer in a
   sentence or two, then a dataset for each step and the component that shows it, then a markdown
   component with what the analysis doesn't show.
4. Run it with `notebook.run` and `draft: true`. It names the step that fails. Fix that step and run
   it again.
5. Read each step's rows with `dataset.run` and `draft: true`. If they differ from the answer in the
   chat, find out why and correct the text before you say it is done.

## Steps

Each step is a dataset, named in lowercase words joined by underscores for what it holds, such as
`first_orders`. A step reads only the steps above it, by their names. To put one above a step
already there, name that step under `before` in `dataset.add`.

- **Metrics:** measures and dimensions from a cube, as in any app. Use these first: they are the only
  governed numbers in a notebook. A notebook has no inputs, so write dates out, such as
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

## What to say

Call numbers from warehouse tables or Python Analysis, never governed. Only its owner sees a notebook
for now, and it can't be published. Steps run only when someone runs them, so say when the rows
are from if they matter. If a number should be used elsewhere, offer to make it a metric.
