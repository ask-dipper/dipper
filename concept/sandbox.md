# Sandbox and code

Being built. The in-app agent runs scripts that read and edit drafts, and asks once for the changes a script lists, and a pipe's draft can hold Python (phases 3 to 5). Custom components come later.

Some work has no command to do it, or needs more than one command at a time: a forecast over a query's rows, the same tile made twelve times, or a loader for a tool no pipe covers. The sandbox runs code for that. It sits on top of commands and never goes around them, so Dipper keeps one way to change a workspace.

## One execution model

- **Commands are the only way to change the workspace.** Apps, hubs, the Cube model, dbt models, `access.yaml`, and every other file in the client repo change only through typed commands ([commands](commands.md)). Neither the in-app agent nor code it writes edits a file directly. Role checks, the Allow question, commits as the person, the page changing live, [phrases](agent-runtime.md#phrases), and the [evals](evals.md) all live in commands, and a direct file write would skip every one of them at once.
- **Code in the sandbox calls the same commands.** It has `dipper`, a Python module that runs commands as the person, so a script that makes twelve tiles makes twelve `app.edit` calls, each checked as if the agent had made it.
- **Reading and math are free.** A script may read through any read command the person may run and compute what it likes over the rows ([below](#analysis)).
- **Raw code only where no command fits.** Today that is a [pipe's loader](connectors.md#adding-an-api-source). Later it may be a [custom component](#later-custom-components). Raw code always goes through a draft, a check, and a publish, like the Cube model and dbt models.

## The sandbox

- **`code.run`** takes Python and runs it once in a fresh sandbox. The agent writes the code; the person sees it under "View activity" beside the step, with what it printed and returned.
- **What a run gets.** A pinned image with Python, pandas, NumPy, SciPy, statsmodels, scikit-learn, and DuckDB, plus the `dipper` module. No package installs at run time.
- **What a run calls.** Reads and draft edits, through `dipper`, as the person, with their role and groups. A command that would ask the person first, a write that takes effect straight away or an external command, isn't run inside a run. The run lists those calls, and the agent asks once for the batch, as in "Publish these 12 apps?" with each one named. A yes covers exactly those calls with those inputs, which Dipper runs as the person, one by one, and reports each. A refusal runs none of them.
- **How a run reaches Dipper.** Over a pipe, not the network: Dipper holds the container's standard input and output, and each command call is one line out and one line back. Dipper runs each call as the person who asked, with their role and groups, and records it as a usage event from the sandbox ([measurement](measurement.md#usage-events)). There is no token to leak and no network to filter.
- **What a run returns.** Text, and at most one table, which the chat shows as an answer labeled Analysis, as for the [statistics commands](statistics.md). Draft edits show live on the page as any draft edit does.
- **`code.run` is a write that doesn't ask,** since a run itself does nothing that would ask. It never replays after a crash: an interrupted run is reported as possibly done.
- **Where it lives.** In the `code` [command set](agent-runtime.md#command-sets). In-app agent only: no CLI or external MCP adapter, since those callers have their own code.

## Analysis

- Rows come into a run only through `query.run`, `dataset.run`, and other read commands, so a run sees exactly what the person sees: their groups apply, and customer names and emails stay masked for people outside `pii` ([privacy](privacy-and-retention.md#what-reaches-an-ai-model)). A run has no warehouse login and no access to Cube or the lake but through commands.
- Results are Analysis, never governed. A number from a script is not a metric, and the agent says how it was worked out.
- The statistics commands stay. They are fixed, tested methods the agent should prefer; the sandbox is for what they don't cover.

## Security

The sandbox runs code an AI model wrote, possibly after reading text someone outside the client wrote ([untrusted content](agent-runtime.md#untrusted-content)). Each limit holds even if the agent is fooled.

- **Isolation.** One container per run, under a kernel sandbox such as gVisor, as a user with no privileges, on a read-only image with one scratch folder that is deleted with the container. No host folders, no Docker socket, no other client's anything.
- **Network.** None. A run reaches Dipper only through its pipe. It can't fetch a page or send data anywhere: `web.read` stays the only way to the web, with its question per host.
- **Secrets.** A run holds none, not even a token.
- **Limits.** Starting values, to tune: 2 CPUs, 2 GB of memory, 60 seconds, 100 command calls, 10 MB of rows in, and 1 MB of output back to the AI model. A run over a limit stops and says which.
- **What a run costs.** Compute only: a container for up to 60 seconds. The AI model's tokens for writing the script and the queries the script runs are counted as they are today ([AI models and usage](models-and-usage.md)). Runs don't count against the monthly caps; each run's time is recorded with its usage event, so a cap can come later if runs prove costly.
- **Who.** Anyone who can chat. A code run is one `code.run` call: the agent writes a script and it runs once. Questions, queries, and edits made through commands are not code runs; the agent reaches for one only when a statistics command or a single command won't do. A run can do only what the person can, and each command it calls checks its own role.

## Later: custom components

Agent-written components are deferred today ([overview](../CONCEPT.md#deferred)). When they come, they follow the same rule as a loader:

- **A draft** holds one component's React code, beside the app's draft.
- **The check** type-checks it and draws it in headless Chromium with sample rows, in the sandbox, and says whether it drew, as `app.check` does.
- **It runs in a sandboxed frame** with no network and no access to the page, and gets its rows only from governed datasets the app already has.
- **Publish** takes a developer, and the component is labeled as custom, never governed.

## Phases

1. **Secrets and presets.** Built. The key form, and adding a preset from Pipelines' standard library from the chat ([connectors](connectors.md#adding-an-api-source)). No sandbox yet.
2. **Custom pipes from a REST API.** A loader drafted as dlt's REST API settings, checked by a job in Pipelines that loads a sample into a scratch schema, kept in the client repo, and published by an admin.
3. **The sandbox for analysis.** Built. `code.run` with read commands only.
4. **Python resources for custom pipes.** Built. For APIs the REST API settings can't describe, written in the draft and tried here offline with `source.pipe.test` ([connectors](connectors.md#the-draft)).
5. **Scripts that edit drafts.** Built. Draft-edit commands open to runs, and one question for a batch of writes.
6. **Custom components.**

## Open questions

- **Saving a script's result.** Can an app keep a script as a dataset that runs again, or are script results only ever chat answers?
- **The kernel sandbox.** gVisor in Docker, or Firecracker microVMs, on a hosted stack?
