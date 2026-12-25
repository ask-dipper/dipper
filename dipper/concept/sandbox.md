# Sandbox and code

Being built. Agents run scripts that read and edit drafts, in the chat and over the external MCP, and the chat asks once for the changes a script lists. A pipe's draft can hold Python (phases 3 to 5, and 7). [Custom components](custom-components.md) are separate: their code runs in the browser, not here.

Some work has no command to do it, or needs more than one command at a time: a forecast over a query's rows, the same tile made twelve times, or a loader for a tool no pipe covers. The sandbox runs code for that. It sits on top of commands and never goes around them, so Dipper keeps one way to change a workspace.

## One execution model

- **Commands are the only way to change the workspace.** Apps, hubs, the Cube model, dbt models, `access.yaml`, and every other file in the client repo change only through typed commands ([commands](commands.md)). Neither the in-app agent nor code it writes edits a file directly. Role checks, the Allow question, commits as the person, the page changing live, [phrases](agent-runtime.md#phrases), and the [evals](evals.md) all live in commands, and a direct file write would skip every one of them at once.
- **Code in the sandbox calls the same commands.** It has `dipper`, a Python module that runs commands as the person, so a script that makes twelve tiles makes twelve `app.edit` calls, each checked as if the agent had made it.
- **Reading and math are free.** A script may read through any read command the person may run and compute what it likes over the rows ([below](#analysis)).
- **Raw code only where no command fits.** Today that is a [pipe's loader](connectors.md#adding-an-api-source). A [custom app](custom-apps.md) is code too, and so is a [custom component](custom-components.md). Raw code always goes through a draft, a check, and a publish, like the Cube model and dbt models.

## Scripts by default

Work that takes more than one command is one script by default. The script passes each result to the next step and returns only what the agent needs, so rows the agent never quotes don't fill its context, and steps don't wait for a turn each. A single lookup, edit, or function stays a command of its own: a script would add a container's start and nothing else. When a later step depends on judging what an earlier one found, the agent reads the finding and writes the next script.

A question that one query answers never needs the sandbox, so Dipper still answers where none is set up, with commands one at a time.

## The sandbox

- **`code.run`** takes Python and runs it once in a fresh sandbox. The agent writes the code; the person sees it under "View activity" beside the step, with what it printed and returned.
- **What a run gets.** A pinned image with Python, pandas, NumPy, SciPy, statsmodels, scikit-learn, and DuckDB, plus the `dipper` module. No package installs at run time.
- **What a run calls.** Reads and draft edits, through `dipper`, as the person, with their role and groups. A command that would ask the person first, a write that takes effect straight away or an external command, isn't run inside a run. The run lists those calls, and the agent asks once for the batch, as in "Publish these 12 apps?" with each one named. A yes covers exactly those calls with those inputs, which Dipper runs as the person, one by one, and reports each. A refusal runs none of them. In the chat, a run also refuses the commands whose whole point is to show the person something, such as `view.open`, `draft.preview`, `source.key.form`, and `view.screenshot`: the agent runs each as a call of its own. After the other commands, the chat does what it does after a call of its own, even when the script then fails: it opens an app the script created, previews the custom apps it drafted, shows the cards of the [functions](functions.md#result) it ran, and follows the runs it started. There are two exceptions. The automatic `app.check` after an app edit doesn't run, so the agent calls it in the script, and of several new apps only the last opens. The chat shows at most 10 functions' cards and 4 pictures of drafted custom code from one run, and names or counts what it leaves out. Pictures come only when the script succeeds.
- **How a run reaches Dipper.** Over a pipe, not the network: Dipper holds the container's standard input and output, and each command call is one line out and one line back. Dipper runs each call as the person who asked, with their role and groups, and records it as a usage event from the sandbox ([measurement](measurement.md#usage-events)). There is no token to leak and no network to filter.
- **What a run returns.** Text, and at most one table, which the chat shows as an answer labeled Analysis, as for a [function](functions.md). Draft edits show live on the page as any draft edit does.
- **`code.run` is a write that doesn't ask in the chat,** since a run itself does nothing that would ask. It never replays after a crash: an interrupted run is reported as possibly done.
- **Where it lives.** In the `code` [command set](agent-runtime.md#command-sets), for the in-app agent, the external MCP through its two run tools ([external MCP](external-mcp.md)), and the CLI. The web app has neither command.
- **Over MCP.** `code.read` runs a script that only reads, and is a read command, so a read-only connection may run it. `code.run` also edits drafts, and needs a connection that may make changes. A script reaches only what its connection's profile offers. It can't publish or make any change that would ask first: the call is refused, not listed, since the host shows the person a script and can't ask about each change by name. The agent makes that change with a call of its own.

## Analysis

- Rows come into a run only through `query.run`, `dataset.run`, and other read commands, so a run sees exactly what the person sees: their groups apply, and customer names and emails stay masked for people outside `pii` ([privacy](privacy-and-retention.md#what-reaches-an-ai-model)). A run has no warehouse login and no access to Cube or the lake but through commands.
- What a script works out is Analysis, never governed. A number from a script is not a metric, and the agent says how it was worked out.
- Rows a script shows stay governed. `dipper.query(q, show=True)` puts Dipper's own copy of the rows in the result, taken before the script sees them, so the script can't change them. The agent tags numbers in them as it does a query's ([chat](chat.md#numbers)), named after the run: `q3f9a1-2` is the second query it showed. A run shows at most 20 queries, with 200 rows of each.
- The agent prefers a saved [function](functions.md) to its own version of one. A script is for what they don't cover, and calls them with `dipper.function`. A script worth keeping becomes a function.

## Security

The sandbox runs code an AI model wrote, possibly after reading text someone outside the client wrote ([untrusted content](agent-runtime.md#untrusted-content)). Each limit holds even if the agent is fooled.

- **Isolation.** One container per run, under a kernel sandbox such as gVisor, as a user with no privileges, on a read-only image with one scratch folder that is deleted with the container. No host folders, no Docker socket, no other client's anything.
- **Network.** None. A run reaches Dipper only through its pipe. It can't fetch a page or send data anywhere: `web.read` stays the only way to the web, with its question per host.
- **Secrets.** A run holds none, not even a token.
- **Limits.** Starting values, to tune: 2 CPUs, 2 GB of memory, 60 seconds, 100 command calls, 10 MB of rows in, and 1 MB of output back to the AI model. A run over a limit stops and says which. The 60 seconds start once the run has its turn. They stand still while a command the script called waits for a turn of its own, such as for a function, or for an [AI answer](functions.md#ai-columns), for up to 60 seconds in all.
- **Taking turns.** Scripts that call commands wait in one line, and code that calls none, such as most functions, in another, so a script never waits for the place it holds itself. In each line the server runs only as many containers at a time as its processors and memory allow, and one for each person. The next free place goes to someone else who is waiting before the same person again. A run that waits 2 minutes without a turn, or finds its line full, is refused and says Dipper is busy.
- **What a run costs.** Compute only: a container for up to 2 minutes, 60 seconds of its own and at most 60 more waiting for commands it called. The AI model's tokens for writing the script and the queries the script runs are counted as they are today ([AI models and usage](models-and-usage.md)). Runs don't count against the monthly caps; each run's time is recorded with its usage event, so a cap can come later if runs prove costly.
- **Who.** Anyone who can chat or connect over MCP. A code run is one `code.run` or `code.read` call: the agent writes a script and it runs once. A run can do only what the person can, and each command it calls checks its own role.

## Phases

1. **Secrets and presets.** Built. The key form, and adding a preset from Dipper's standard library from the chat ([connectors](connectors.md#adding-an-api-source)). No sandbox yet.
2. **Custom pipes from a REST API.** Built. A loader drafted as dlt's REST API settings, checked by a job in Dipper Connectors that loads a sample into a scratch schema, kept in the client repo, and published by a developer or the support account.
3. **The sandbox for analysis.** Built. `code.run` with read commands only.
4. **Python resources for custom pipes.** Built. For APIs the REST API settings can't describe, written in the draft and tried here offline with `source.pipe.test` ([connectors](connectors.md#the-draft)).
5. **Scripts that edit drafts.** Built. Draft-edit commands open to runs, and one question for a batch of writes.
6. **Custom components.** Built apart from the sandbox: their code runs in the browser ([custom components](custom-components.md)).
7. **Scripts by default, and over MCP.** Built. The chat chains commands in scripts, shown queries stay governed, and the external MCP's run tools take scripts.

## Open questions

- **Saving a script's result.** Can an app keep a script as a dataset that runs again, or are script results only ever chat answers?
- **The kernel sandbox.** gVisor in Docker, or Firecracker microVMs, on a hosted stack?
