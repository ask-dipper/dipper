# Functions

A function is saved Python that takes data, works something out, and returns data in a known shape. Dipper ships ten for the questions people ask about change and difference ([statistics](statistics.md)). A brand saves its own beside them, and functions call each other, so a pipeline is a function too.

## Where a function lives

| Name | Who can use it | Who writes it |
|---|---|---|
| `builtins.stats.trend` | Everyone, in every workspace | Ships with Dipper. Read-only, and its source is there to read and copy as a model of a good one. |
| `workspace.ltv` | Everyone in the workspace | Any editor drafts one. A developer or an admin publishes it to `functions/ltv.py` in the client repo. |
| `apps.<app>.<name>` | One [custom app](custom-apps.md#on-demand-python-functions) | The app's editors, in the app's own `functions/` folder. |

An app's function may use the workspace's and the built-in ones. What everyone shares never rests on one app's own code, so a workspace function can't use an app's.

## The file

One Python file. Its docstring says what it answers, the first line as a summary. `run(...)` does the work, with a type on every argument: a DataFrame for a table, plain types for the rest. A column is named by an argument, never written in, so one function works on any data. `run` returns a DataFrame, or a dictionary of a summary, warnings, any values, and any DataFrames by name. `RETURNS`, when the file has one, lists the columns each table must have, and a run that leaves one out fails.

`dipper.function("workspace.ltv")` returns another function to call. The name is written out, since Dipper reads the names from the source to send each function along. Functions that use each other in a circle are refused.

## A run

- `function.run` takes a function's name, a query for each table, and its other arguments. Dipper runs the queries as the person, so their role, groups, and masking apply as for any query ([access](access.md)), and an answer can't hold a row they couldn't read.
- Dipper checks the names of the arguments before it runs a query. Python checks their values.
- A table has up to 200,000 rows. A query with more is refused, not sampled, unless it sets its own limit, which the result says.
- The function runs once in the [sandbox](sandbox.md), with no network and no keys. One whose source reads through `dipper.query` or `dipper.call` may run read commands as the person, and one that names a [connection](connections.md) with `dipper.http` may use that outside API. One that names an [MCP server](mcp-servers.md#in-a-function) with `dipper.mcp` may call the tools there that are set to Always allow, and one function can use both. Any other can call nothing. `function.run` changes nothing: it lists what the function would change in another tool, and only `function.apply` [makes the changes](connections.md#making-changes).
- An equal run gives the earlier result, and starts no container. Equal means the same function and all it uses, in a routine or outside one, the same rows, the same arguments, and the same UTC day. Each person's own queries always run first, so nobody gets a result from rows they can't see. The newest 64 results are kept in memory, at most 16 MB, and failures aren't. A function that reads for itself always runs.
- A script in the sandbox calls functions the same way, on DataFrames it already has.
- `function.list` has every function with how to call it. `function.get` shows one's source, what it uses, what uses it, and the `code` that names all of it as it is now.

## Time series

The one check every table gets. Unfinished periods are left out, by the client's calendar and by how far the data is known to be complete, since a half-finished week looks like a drop. A series with a missing period is refused, with the periods named, instead of a gap being read as zero. In a table split by groups, a group may start late or stop early, so the function decides what a gap means. `includeIncomplete` turns the check off, and the result says so. An [app dataset a function reads](datasets.md#function-datasets) gets the same check.

## Result

Every run returns the same shape: a summary in plain words when the function gives one, warnings, values, and tables of up to 10,000 rows each. It is always labeled Custom calculation. The chat keeps each result's card under "View activity": the label, the summary, and the warnings, with the values and tables under "How this was worked out."

## AI columns

`ai.ask` adds columns an AI model fills in to rows that already exist, such as a name for each customer group. Ask "group our customers and name each group" and the names are a real column to chart by.

- The caller names an earlier result, says what to work out, and declares each new column: its name, its kind, what it holds, and any fixed choices. A script passes the rows instead.
- The fast model sees only the numbered rows and the request, and can use nothing in Dipper. It returns each row's number and the new values, so it never repeats a figure. An instruction hidden in a row can at worst get a silly value written.
- Every row comes back exactly once, with each value of the declared kind, or the model is asked once more and then the call fails.
- One question takes up to 200 rows and 48,000 characters. Text is at most 120 characters a cell, so free text fits about 100 rows. A bigger question is refused before it costs anything.
- Contact details are hidden from the model unless the person may see them, in the CLI too.
- The result isn't governed, and says that AI wrote part of it. So do a script that used it and any chart or table made from them. New columns end in "(AI)", in a download too.
- It counts toward the [AI limits](models-and-usage.md#caps). It changes nothing, so chat doesn't stop to ask, but it spends money, so a sign-in that only reads, a personal token, and a saved function can't use it.

## Who writes them

- Any editor drafts a workspace function with `function.draft`, which loads the file in the sandbox before it saves. An editor sees and changes only their own drafts. Developers and admins see them all.
- `function.run` with `draft: true` runs the drafts the person can see, of the function and of those it uses. It gives the `code` that ran, which [a routine that runs a draft](routines.md#a-routine-without-ai) keeps to.
- A developer or an admin publishes with `draft.publish`, as for any [versioned draft](edit-lifecycle.md). The functions it uses have to be published first. The question before a publish names what else uses the function and changes with it.
- `function.remove` refuses while another function or an app uses it, one of its datasets included. It counts the apps the person can't open, and never names them.

## Later

- A function's result written to the warehouse on a schedule.
