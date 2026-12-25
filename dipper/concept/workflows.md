# Workflows

A workflow is a saved list of steps, where a step can use what an earlier one gave: query last week's new customers, group them, have Dipper name each group, then send the groups to a coworker. Each step is a [task](../GLOSSARY.md): one [command](commands.md), one [function](functions.md) or another workflow. A run by hand, from the chat, or on a [routine](routines.md#a-routine-without-ai) is the same.

Use a command or a function when one does the whole job. Use a [skill](skills.md) when each time needs judgment. A workflow is for steps that are known beforehand.

## The file

`workflows/<name>.yaml` in the client repo holds one, so Git keeps its history:

```yaml
title: New customers by group
inputs:
  from: { type: date }
  to: { type: date }
steps:
  - id: customers
    task: command:query.run
    input:
      measures: [orders.count, orders.net_revenue]
      dimensions: [orders.customer_key]
      timeDimensions: [{ dimension: orders.ordered_at, dateRange: [$from, $to] }]
  - id: grouped
    task: function:builtins.stats.cluster
    input:
      tables: { data: { rows: $customers.rows } }
      params: { columns: [orders.count, orders.net_revenue] }
  - id: names
    task: command:ai.ask
    input:
      ask: Name each group of customers by what sets it apart.
      source: { rows: $grouped.tables.clusters.rows }
      columns: [{ name: group_name, type: string, about: Two or three words }]
  - id: tell
    task: command:inbox.send
    when: { value: $customers.rows, atLeast: 1 }
    input: { to: [sam@acme.com], text: $grouped.summary }
output: { groups: $names, note: $grouped.summary }
```

- **Inputs** are text, a number or a date. One without a default must be given.
- **A value written `$from` or `$customers.rows`** is an input, or what an earlier step gave. Only a whole value can be one, so text that mentions a dollar sign stays as written. A text that starts with one and a letter is written with two: `$$name`. What a value holds is never read as another one.
- **`when`** leaves a step out unless a number is at least, or below, another. Rows count as how many there are. What a step that was left out gives is empty.
- **Steps** run one after another, 20 at most. Each uses only the ones before it.
- A step can't change routines, needs a chat, or send something to an outside service.

Every mistake is named before anything is saved or run: a step that uses a later one, a command or function that isn't there, an input its task doesn't take, or workflows that run each other in a circle. `workspace.validate` checks the published files.

Renaming a metric changes its name in every workflow, and a metric that one uses can't be removed. Neither can a function or a workflow that another one runs.

## A run

- **It has its person's access,** at each step.
- **It keeps the steps it started with,** those of the workflows it runs among them. An edit never changes a run under way.
- **A step that changes something asks first,** with exactly what it would do. The question goes to its person's [Inbox](inbox.md), and [a yes](work.md#a-yes) is theirs alone. A no ends the run.
- **A restart** carries on from the last step that finished.
- **When a step fails,** the run ends, and Inbox says which step and why. **Try again** carries on from that step and repeats nothing that was done. A step that only reads is first tried again by itself when a service was down for a moment. A change that was cut off is [never repeated by itself](work.md#when-something-goes-wrong).
- **Its page,** `/runs/<id>`, shows each step: not started, left out, running, waiting for an answer, done or failed. Only its person sees the steps.
- **What steps pass on** is 10,000 rows a step at most, and is deleted when the run ends. The run keeps its output, and the log keeps what was asked and answered.

## Who writes them

An editor or a developer drafts one, most often by asking in chat. `workflow.run` with `draft: true` tries it. The author publishes it with `draft.publish`, [as for other drafts](edit-lifecycle.md). An editor publishes their own, since a workflow does nothing its runner couldn't do by hand, and asks before each change. Everyone here can run a published one. A private workflow is not built.

| Command | What it does | Who |
|---|---|---|
| `workflow.list`, `workflow.get` | Lists them, and shows one | Everyone |
| `workflow.run` | Runs one | Everyone |
| `workflow.draft`, `workflow.remove` | Saves a draft, and removes a published one | Editors |
| `run.get`, `run.retry` | Shows a run's steps, and tries it again | The person it runs as |

## Not built yet

Branches and loops are left out until a real workflow needs one. Two steps with opposite `when`s choose between two things, and one step can take every row at once. This is how they would be written, so the file has room for them:

```yaml
# A branch: the first list whose `when` fits runs. The step gives what that list's last step gave.
- id: size
  either:
    - when: { value: $customers.rows, atLeast: 100 }
      steps: [{ id: grouped, task: function:builtins.stats.cluster, input: { … } }]
    - steps: [{ id: listed, task: command:query.run, input: { … } }]

# A loop: the steps run once for each row, 100 at most. The step gives a list of what each gave.
- id: letters
  each: $names.tables.rows.rows
  as: group
  steps:
    - { id: sent, task: command:inbox.send, input: { to: [sam@acme.com], text: $group.group_name } }
```
