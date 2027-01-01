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
- `function.list` has every function with how to call it. `function.get` shows one's source, what it uses, and what uses it.

## Where it runs

Each run of a saved function is [work](work.md) of the person's own, whoever starts it: a chat, the CLI, Claude or ChatGPT, or a [routine](routines.md#a-routine-without-ai) on its schedule. All have the same limits and the same line.

- **Limits.** 10 minutes, 1,000 calls and 100 MB of results, whether it reads or makes changes, with the [sandbox](sandbox.md#security)'s 2 GB of memory and 2 CPUs. 100 MB of ordinary JSON takes up to 1 GB in Python, and a run that needs more memory than it has stops and says so.
- **A quick one answers at once.** Whoever starts a function waits up to 20 seconds for it, and Stop in the chat ends it. After that it goes on by itself and they get its run instead, which `run.get` and `run.wait` read and `run.cancel` stops. Dipper's chat [follows it](chat.md#a-followed-run): the agent ends its turn, the person can go on writing, and the result comes when the run ends. From then on Stop ends only what the agent is doing, not the run. The CLI waits with `--wait`.
- **A slow one makes room.** A function starts in one of the places [scripts](sandbox.md#security) have, and keeps it for a minute. Then it goes on in a long place: one on the server, or two with at least 8 processors and 16 GB of memory. So a quick function never waits for a 10-minute one.
- **When no long place is free** after that minute, the function stops, waits for one, and starts again from the beginning there. This happens at most once in a run, and only while it has asked for no change in another tool. Nothing it asks for once it is told to stop is sent. One that has asked for a change keeps the place it has and goes on.
- **When the server stops,** a function under way stops too. One that has asked for no change starts again once the server is back. One that has says what it changed, and never runs again by itself. While someone still waits for the answer, it ends for good, since nobody would hear of it.
- **Who sees it.** Only the person it ran as sees its name, inputs and result, for 7 days. An admin sees that there is work, and can stop it.
- **What waits for its answer runs at once,** with the limits of a [script](sandbox.md#security): a function that a script calls, one that another function calls, and the calculation of an app's page.

## Time series

The one check every table gets. Unfinished periods are left out, by the client's calendar and by how far the data is known to be complete, since a half-finished week looks like a drop. A series with a missing period is refused, with the periods named, instead of a gap being read as zero. In a table split by groups, a group may start late or stop early, so the function decides what a gap means. `includeIncomplete` turns the check off, and the result says so. An [app dataset a function reads](datasets.md#function-datasets) gets the same check.

## Result

Every run returns the same shape: a summary in plain words when the function gives one, warnings, values, and tables of up to 10,000 rows each. It is always labeled Custom calculation. The chat keeps each result's card under "View activity", or under Dipper's line when the run ended later: the label, the summary, and the warnings, with the values and tables under "How this was worked out."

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
- `function.remove` refuses while another function, an app or an [alert](alerts.md#from-a-component) uses it, one of its datasets included. It counts the apps and alerts the person can't open, and never names them.

## Writing a result

`function.write` runs a function and saves a table it returns in the warehouse, such as a churn score for each customer. The scores are then a table like any other, for models, metrics, apps and other functions.

- **Who.** Developers, from the chat and the CLI. From the chat it asks first. It takes what `function.run` takes, and the table's name, so the function still reads only what the person may.
- **Where it goes.** Dipper has no login that can write to the warehouse. It leaves the rows as a file in a folder it shares with Dipper Connectors, and starts `function_results_load`, which replaces `raw_functions.<table>`. The file is deleted a day later.
- **The whole table, each time.** A write holds up to 200,000 rows, and Dipper refuses a bigger one. A result with no rows, or a column whose type differs from the table's, fails the load and leaves the table as it was.
- **The first time,** a developer declares the table with [`source.declare`](connectors.md#declaring-raw-tables), deciding which columns hold personal data, then adds a dbt model and a cube over it. The build that follows each later load brings in the new rows.
- **On a schedule,** it is the task of a [routine without AI](routines.md#a-routine-without-ai), so scores stay current.
- **On to another tool.** A second function reads the scores and [makes the changes](connections.md#making-changes) there. `function.write` refuses a function that makes changes.
