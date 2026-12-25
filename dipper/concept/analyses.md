# Analyses

An analysis is a place for deeper work than cubes allow. It holds text and steps, each of which runs a query or some Python over the steps above it. Its numbers aren't governed, so it is for finding something out. A dashboard is for numbers people rely on.

An analysis is an [app](apps.md) with `analysis: true` in its file. Its steps are the app's [datasets](datasets.md) and its text and charts are the app's components, so the agent and the page edit it in a draft like any other app. There is no kernel and nothing stays in memory between runs.

Built: keeping a chat answer as an analysis, running it, and adding and editing steps by hand, for developers. Not built yet: publishing and sharing, and turning a step into a metric or a saved function.

## Steps

| A step | Its dataset | Reads |
|---|---|---|
| Metrics | A Cube dataset | The Cube model, as in any app. These numbers are governed. |
| SQL on warehouse tables | `source: warehouse`, `sql` | Any table Cube's login can read, with the checks and limits of [`warehouse.query`](data-stack.md#querying-the-warehouse), but up to 10,000 rows |
| SQL on the steps above | `source: derived`, `sql` | Earlier steps, as tables ([derived datasets](datasets.md#derived-datasets)) |
| Python | `source: python`, `code`, `tables` | Earlier steps, as pandas DataFrames. `run` in the code returns one. |
| A saved function | `source: function` | Earlier steps ([function datasets](datasets.md#function-datasets)) |

- Only an analysis can have the `warehouse` and `python` sources. On a dashboard, Python is a saved [function](functions.md), which someone reviews before it is published.
- The page lists steps in the order of the layout, each after the steps it reads. A step no component shows gets a table, after the step declared before it.
- An analysis has no inputs and no filter bar. It can't show a custom component, a driver tree, a dynamic summary, a sparkline or a badge on Home, which ask for more than a step's own rows.
- Whatever a warehouse table or Python has a part in is marked Not governed. SQL over such a step is too.
- Dipper reads the type of a warehouse step's column from its values. A time with a time zone stays text.

## Running steps

Opening an analysis runs nothing. It shows what each step returned the last time the person ran it.

- **Run on a step** runs it, after any step it reads that changed or never ran. **Run all** runs every step in order. In the chat and the CLI this is `analysis.run`.
- **A step reads kept rows.** SQL and Python work on the rows the steps above returned, not on their queries again, so what a step was worked out from is what the page shows. A step whose upstream was cut at 10,000 rows is refused, since it would be worked out from part of the data.
- **A failed step stops the run** and says why. The steps before it keep what they returned.
- **Changed since** marks a step when it was edited after it ran, or when a step it reads was edited or ran again. New data in the warehouse or a change to a saved function doesn't mark it.
- Each person's results are their own, in Dipper's database, one per step: a new run replaces the last. They go when the draft is discarded, and aren't shown again once the person's groups or scopes change. A step may keep up to 10 MB.
- `dataset.run` and a CSV download give the kept rows. They never query.

## Editing by hand

Each change is an op the agent also sends, so it lands in the draft and Undo takes it back.

- **Code** is typed into the step. Leaving the box keeps it. Cmd or Ctrl+Enter keeps it and runs the step. Refused code stays in the box with the reason under it, and doesn't run. Tab indents, and Escape leaves the box.
- **What Python reads** is a row of buttons under its code, one for each step above it. A step it is given goes to `run` under the step's name.
- **A line between steps** adds one there: SQL on warehouse tables, SQL on the steps above, Python, or text. A new step already runs, for its author to change. The one over warehouse tables starts by listing them. Its name is chosen as it is added.
- **Table, Bars, Line or Number** changes how a step's rows are drawn, with columns picked from their types. Its Edit menu is the one every component has ([apps](apps.md#hand-edits)).
- **Removing a step** removes what shows it. A step that read it fails at its next run.

The agent does the rest: a step on metrics, another name for a step, moving one, and any other chart. The code boxes use no editor library.

## Who can use one

Developers only, for now. A warehouse table has no access rules or personal-data flags, so nothing could decide what someone else may see. Developers can already read those tables with `warehouse.query`. An analysis is in a draft its owner sees, as do admins who are developers, and publishing one is refused.

## Keeping a chat answer

Under an answer in the [chat](chat.md#next-steps), **Keep as an analysis** asks the agent to rebuild it. The agent writes the answer as text and its queries and scripts as steps, runs them, and compares the result with the answer before it says it is done. It follows the `build-an-analysis` guide.
