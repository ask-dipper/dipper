---
description: Save several steps that run one after another, by hand or on a routine.
for: editors
commands:
  [
    workflow.list,
    workflow.get,
    workflow.draft,
    workflow.run,
    draft.get,
    draft.publish,
    routine.create,
    run.get,
    run.retry,
  ]
---

## Decide whether it is one

A workflow is for the same several steps done again, where each step is known now. Use a
command or a function when one does the whole job, and a skill when each time needs judgment.
Read `workflow.list` first: change a workflow that nearly fits instead of adding one.

## Do each step once in the chat

Run every read yourself before you write the workflow, so you know what each gives. Use
`command.describe` for a command's exact input and `function.get` for a function's
arguments. Only what a step returns can go into a later step.

## Write it

Each step has an `id`, a `task` and an `input`. A task is `command:query.run`,
`function:workspace.groups` or `workflow:weekly_groups`.

- `"$week"` is the input week. `"$customers.rows"` is what the step customers gave under
  rows, and `"$customers.rows.0.orders.count"` is one value in it.
- Only a whole value can be one. "Hello $name" stays as written.
- A text that starts with a dollar sign and a letter is written with two: `"$$name"`.
- A step uses only the steps before it.
- `when: { value: "$customers.rows", atLeast: 1 }` leaves the step out unless the number
  fits. Rows count as how many there are. What a step that was left out gives is null.
- There are no branches and no loops. For either or, give two steps opposite `when`s. To do
  something for each row, pass all the rows to one step.

The shapes that steps pass on:

| Step | It gives |
|---|---|
| `query.run` | `rows` |
| `function.run` | `summary`, `values`, and `tables`, each with `rows`, such as `"$grouped.tables.clusters.rows"` |
| `ai.ask` | The same as a function, with its rows under `tables.rows.rows` |
| A workflow | Its `output` |

A function takes rows as `{ tables: { data: { rows: "$customers.rows" } } }`. `ai.ask` takes
them as `{ source: { rows: "$grouped.tables.clusters.rows" } }`, 200 at most. A step hands on
10,000 rows at most, so group in the query first.

```json
{
  "name": "weekly_groups",
  "title": "New customers by group",
  "inputs": { "from": { "type": "date" }, "to": { "type": "date" } },
  "steps": [
    {
      "id": "customers",
      "task": "command:query.run",
      "input": {
        "measures": ["orders.count", "orders.net_revenue"],
        "dimensions": ["orders.customer_key"],
        "timeDimensions": [{ "dimension": "orders.ordered_at", "dateRange": ["$from", "$to"] }]
      }
    },
    {
      "id": "grouped",
      "task": "function:builtins.stats.cluster",
      "input": {
        "tables": { "data": { "rows": "$customers.rows" } },
        "params": {
          "columns": ["orders.count", "orders.net_revenue"],
          "encodings": { "orders.net_revenue": "log" }
        }
      }
    },
    {
      "id": "names",
      "task": "command:ai.ask",
      "input": {
        "ask": "Name each group of customers by what sets it apart.",
        "source": { "rows": "$grouped.tables.clusters.rows" },
        "columns": [{ "name": "group_name", "type": "string", "about": "Two or three words" }]
      }
    },
    {
      "id": "tell",
      "task": "command:inbox.send",
      "when": { "value": "$customers.rows", "atLeast": 1 },
      "input": { "to": ["sam@acme.com"], "text": "$grouped.summary" }
    }
  ],
  "output": { "groups": "$names", "note": "$grouped.summary" }
}
```

Dates are inputs, never fixed days, so each run can cover its own week.

## Try it, then publish it

1. Save it with `workflow.draft`. It names every mistake before anything is saved.
2. Run it with `workflow.run`, `draft: true` and real inputs. Say how each step went, and
   link to its `page`. A step that sends or changes something asks
   the person in Inbox, for a draft too. Say so before you run it.
3. Tell the person what each step does, then publish with `draft.publish` and kind workflow.
   An editor publishes their own.

An edit never changes a run under way. Publish an edit in the same way.

## Put it on a routine

Give `routine.create` the task `workflow:weekly_groups`. An input written `"$due"` is the
day the run was due, and `"$due-7d"` is seven days before it, so a late run still covers the
right week. A step that changes something asks each time.

## When a run fails

`run.get` says which step and why. Fix the cause, then `run.retry` carries on from that
step and repeats nothing that was done. A run keeps the steps it started with, so after an
edit start a new one.
