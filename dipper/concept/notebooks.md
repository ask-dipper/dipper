# Notebooks

A notebook is a place for deeper work than cubes allow. It holds text and steps, each of which runs a query or some Python over the steps above it. Its numbers aren't governed, so it is for finding something out. A dashboard is for numbers people rely on.

A notebook is an [app](apps.md) with `analysis: true` in its file. Its steps are the app's [datasets](datasets.md) and its text and charts are the app's components, so the agent and the page edit it in a draft like any other app. There is no kernel and nothing stays in memory between runs.

Built: keeping a chat answer as a notebook, running it, adding and editing steps by hand, sharing it, and making a step a metric or a saved function.

## Steps

| A step | Its dataset | Reads |
|---|---|---|
| Metrics | A Cube dataset | The Cube model, as in any app. These numbers are governed. |
| SQL on warehouse tables | `source: warehouse`, `sql` | Any table Cube's login can read, with the checks of [`warehouse.query`](data-stack.md#querying-the-warehouse). Up to 10,000 rows, with long text kept whole, since later steps work on it |
| SQL on the steps above | `source: derived`, `sql` | Earlier steps, as tables ([derived datasets](datasets.md#derived-datasets)) |
| Python | `source: python`, `code`, `tables` | Earlier steps, as pandas DataFrames. `run` in the code returns one. |
| A saved function | `source: function` | Earlier steps ([function datasets](datasets.md#function-datasets)) |

- Only a notebook can have the `warehouse` and `python` sources. On a dashboard, Python is a saved [function](functions.md), which someone reviews before it is published.
- The page lists steps in the order of the layout, each after the steps it reads. A step no component shows gets a table, after the step declared before it.
- A notebook has no inputs and no filter bar. It can't show a custom component, a driver tree, a dynamic summary, a sparkline or a badge on Home, which ask for more than a step's own rows.
- Whatever a warehouse table or Python has a part in is marked Custom calculation. SQL over such a step is too.
- Dipper reads the type of a warehouse step's column from its values. A time with a time zone stays text.

## Running steps

Opening a notebook runs nothing. It shows what each step last returned.

- **Run on a step** runs it, after any step it reads that changed or never ran. **Run all** runs every step in order. In the chat and the CLI this is `analysis.run`.
- **A step reads kept rows.** SQL and Python work on the rows the steps above returned, not on their queries again, so what a step was worked out from is what the page shows. A step whose upstream was cut at 10,000 rows is refused, since it would be worked out from part of the data.
- **A failed step stops the run** and says why. The steps before it keep what they returned.
- **Changed since** marks a step when it was edited after it ran, or when a step it reads was edited or ran again. New data in the warehouse or a change to a saved function doesn't mark it.
- What a draft's steps returned is kept in Dipper's database for the person who ran them, one result per step: a new run replaces the last. It goes when the draft is discarded, and isn't shown again once the person's groups or scopes change. A published notebook has [one set of results](#sharing) for everyone. A step may keep up to 10 MB.
- `dataset.run` and a CSV download give the kept rows. They never query.

## Editing by hand

**Apps → New app → Notebook** makes one with no steps yet, to add by hand.

Each change is an op the agent also sends, so it lands in the draft and Undo takes it back.

- **Code** is typed into the step. Leaving the box keeps it. Cmd or Ctrl+Enter keeps it and runs the step. Refused code stays in the box with the reason under it, and doesn't run. Tab indents, and Escape leaves the box.
- **What Python reads** is a row of buttons under its code, one for each step above it. A step it is given goes to `run` under the step's name.
- **A line between steps** adds one there: SQL on warehouse tables, SQL on the steps above, Python, or text. A new step already runs, for its author to change. The one over warehouse tables starts by listing them. Its name is chosen as it is added.
- **Table, Bars, Line or Number** changes how a step's rows are drawn, with columns picked from their types. Its Edit menu is the one every component has ([apps](apps.md#hand-edits)).
- **Removing a step** removes what shows it. A step that read it fails at its next run.

The agent does the rest: a step on metrics, another name for a step, moving one, and any other chart. The code boxes use no editor library.

## Sharing

Developers, and editors with the [`warehouse` scope](access.md#warehouse-access), make, edit and run notebooks, since a warehouse table has no access rules or personal-data flags and they can already read those tables with `warehouse.query`. An unpublished one is a draft its owner sees, as do admins who can make one. Publishing it and choosing who sees it work as for any [app](access.md#what-groups-and-scopes-control).

- **Others see what the last run returned.** Opening a published notebook never queries, for anyone. So it is published only once every step has run as it is. **Run all** on a published one runs it again as the person who presses it, and everyone sees the new rows.
- **Columns are hidden until its author shares them.** Under each step's rows, **Others see** has a button for each column, kept as `shared` in the file. Any other column shows `[hidden]`, in the page, a CSV file and the chat, and a chart that draws one says Restricted. A new column starts hidden. In a shared column, emails and phone numbers show as `[email]` and `[phone]` to anyone without the `pii` scope. Text the author writes is shown as it is.
- **Metrics steps have no such buttons.** The Cube model already says what is personal, and hides it as in any app.
- **A step on metrics someone can't see is locked** for them, with every step worked out from it. A notebook can't be shared with a whole group who couldn't see its metrics.
- **The code stays with people who read the warehouse.** Others see each step's name, kind and rows, and can't copy the notebook or a component from it.
- **People who read the warehouse and hold the `pii` scope see every column.** Without `pii`, they see `[hidden]` too, except in rows they ran themselves in the draft.
- A step whose file changed outside Dipper shows no rows until it runs again.

## Reusing a step

A step's numbers aren't governed. When one is worth relying on, its header has a button that asks the agent to make it something everyone can use. **Make a metric** is on SQL steps, and **Save as a function** is on Python ones.

The agent makes an ordinary draft of a [metric](metrics.md), of a [cube](metrics.md#adding-a-cube) when none has the rows, or of a [function](functions.md). It compares the draft's numbers with the step's, and publishes only when a person says so. Only a developer publishes a metric or a cube, and a developer or an admin a function. For an editor with the `warehouse` scope, the agent drafts the metric or the function and says who publishes it. When no cube has the rows, it says what a developer needs to add. Then the step can use what was published in place of its own code. It follows the `build-a-notebook` guide too.

## Keeping a chat answer

In [chat](chat.md), a person can ask the agent to keep an answer as a notebook they can rerun. The agent writes the answer as text and its queries and scripts as steps, runs them, and compares the result with the answer before it says it is done. It follows the `build-a-notebook` guide.
