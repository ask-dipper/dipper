# Dipper: spec

This file is the overview and index. Details live in the files listed under [Spec files](#spec-files). The words the spec uses are defined in [GLOSSARY.md](GLOSSARY.md).

The spec describes Dipper as it is built today. New work is one self-contained feature at a time, added here when it is designed ([how Dipper grows](#how-dipper-grows)).

## What Dipper is for

Dipper is your business's data, acted on. It is business intelligence (BI) and custom BI tooling: it brings a business's data together, shapes it into numbers people can trust, shows them, and lets people act on them.

Every use of Dipper is that one job, in three steps:

1. **Bring in.** Load data from the tools a business uses, or connect tables it already has.
2. **Shape.** Turn it into tables, metrics, forecasts, and scores that mean the same thing everywhere.
3. **Send out.** Show the result and act on it: in a dashboard, a spreadsheet, a custom app, an alert, or an answer in chat, or by sending it back to another tool (reverse ETL).

A sales dashboard is one use: orders come in, become models and metrics, and go out as charts. Another is churn: customer history comes in, becomes a score for each customer, and goes out to the email tool. The two differ only in what they shape and where it goes. They share the loads, definitions, schedules, access rules, approvals, and history.

### Where each step stands

| Step | Built | Not built |
|---|---|---|
| Bring in | [Connectors](concept/connectors.md), a client's own pipes, [tables a client already has](concept/data-stack.md#who-runs-the-stack), and a function that reads an [outside API](concept/connections.md) | Files from chat as data, and pushed data |
| Shape | dbt models, [metrics](concept/metrics.md), and [functions](concept/functions.md) in Python | A function's result written to the warehouse, such as a score for each customer |
| Send out, to people | [Apps](concept/apps.md) and their exports, [chat](concept/chat.md), [alerts](concept/alerts.md), [routines](concept/routines.md), the [Inbox](concept/inbox.md), and Claude or ChatGPT | Slack |
| Send out, to other tools | One tool call at a time to a [connected service](concept/mcp-servers.md), from chat or a routine, within the limits the workspace sets, and [a function's changes](concept/connections.md#making-changes) in one or several of them, up to 50 a run, each able to use the last one's reply, on a schedule too | Sending a large table's rows, such as every customer's score. There is no table sync |

So the churn example doesn't work from end to end yet. The [roadmap](#roadmap) says what is missing.

## Retooling

Dipper is narrowing to the direction above: it is not an operating system for a company, or a general platform for long-running work. **Nothing listed for removal is gone yet.** Each part exists, and works as its page says, until a change removes it. That change also updates the part's concept page and the [glossary](GLOSSARY.md).

### Decided: to remove

- Long-running interactive work: `run.start`, `run.update`, and `run.note`, and their steps, artifacts, and session handoffs ([work](concept/work.md#long-running-work)).
- [Inbox requests](concept/inbox.md#requests) that ask a colleague to approve exact commands.
- [Suggestions about repeated work](concept/business-context.md#repeated-work) and learned [personal preferences](concept/business-context.md#personal-preferences).
- [Routines the workspace owns](concept/routines.md#a-routine-the-workspace-owns), with their own role and groups, managers, and lent sign-ins.
- AI [routines](concept/routines.md) that take actions unattended, and their [standing grants](concept/routines.md#permissions-and-grants). AI-written scheduled reports that only read stay.
- The [`sim/` company simulator](../sim/README.md).

### Decided: to keep

- Data transformation: dbt, Cube, and Python [functions](concept/functions.md).
- Reverse ETL: [connections](concept/connections.md) and `function.apply`.
- Dashboards, [notebooks](concept/notebooks.md), [spreadsheets](concept/spreadsheets.md), and [custom apps](concept/custom-apps.md).
- [Alerts](concept/alerts.md) and scheduled reports.
- [Chat](concept/chat.md).
- [Operational templates](../templates/README.md).
- Outside [MCP servers](concept/mcp-servers.md), in chat and in functions.
- The Auto [approval mode](concept/commands.md), using Jev.

### Direction, not yet designed

A small record of job runs, for scheduled reports, alerts, transformations, and reverse ETL, is to replace the general [work](concept/work.md) kernel. One rule holds: a change to another tool whose outcome is unknown is never resent automatically.

## Overview

Dipper is text-native, agent-first BI and custom BI tooling. Its first clients are small Shopify brands. Each client owns its data models, metric definitions, and apps. Dipper reads through Cube. Dipper includes [Dipper Connectors](../connectors/README.md), a standard library for loading and staging data. Clients with existing reporting tables don’t have to use it.

People work with it in two ways:

- **Chat:** asking questions and acting on the answers in a panel available on every page, plus Claude, ChatGPT, or any other MCP client. An answer about data produces a dataset and a visual.
- **Apps:** dashboards and any other interface connected to the warehouse, laid out on a 12-column grid. Apps can optionally be grouped into **hubs**, shown as tabs with shared filters.

Expected usage: client staff open Dipper on a laptop or desktop for regular dashboards and often ask questions from Claude or similar chat apps with Dipper connected.

Principles:

- Text-native and portable by default. Clients own their published work as human-readable files in Git. Prefer the format the underlying tool already reads, such as Cube YAML or dbt SQL, over a Dipper-only copy. When files alone aren't enough to reuse the work, document what else it needs, including [access rules and runtime settings](concept/metrics.md#portability).
- Agentic from the start. Everything Dipper does is a typed command the CLI runs, on this machine or against a hosted Dipper. The web app, chat, and external MCP are surfaces on top of those commands, and `pnpm check:cli` fails when something is reachable only from one of them ([command registry](concept/commands.md#the-cli)).
- Commands are the only way to change a workspace. Code the agent writes runs in a [sandbox](concept/sandbox.md) and calls the same commands.
- [Three equally valid setups](concept/data-stack.md#who-runs-the-stack): the client runs its data stack, shares the work with Dipper, or manages the whole stack through Dipper. A client can keep any of the three indefinitely.
- Aim to make every data operation available in Dipper, without requiring clients to hand over control. Dipper changes the warehouse only by starting a named job the connected stack exposes, saying what to do and never how. What can't be undone requires the developer role, the person's confirmation, and a refusal while something still uses it ([data stack](concept/data-stack.md)).
- Typed everywhere, parsed at every boundary: input from people, files, Cube results, dbt manifest, Dagster API, MCP.
- One chat interface across every surface.
- Clients choose which AI providers may handle their data, and can run Dipper on [keys of their own](concept/models-and-usage.md#providers-and-keys). Within those limits, people should be able to bring their own AI connection without giving the workspace their credentials ([Personal AI proposal](concept/personal-ai.md)).
- No subagents.
- Governed components.
- Governed metrics. Results from functions are labeled Custom calculation.
- Every metric and dimension is defined once, in the Cube model, so the same word means the same number on every surface.
- Customer personal data is flagged and shown only to people with the `pii` scope and the AI models working for them, and to coworkers such a person invites into a [shared chat](concept/chat.md#shared-chats).
- Central core, per-client config.

## Concepts

Everything in Dipper is made of ten things, defined in the [glossary](GLOSSARY.md#concepts): dataset, metric, task, run, routine, connector, component, app, conversation, and context.

A task is one thing Dipper can do. A run is one time a task or a data stack job was done. A routine says when to do it, and as whom. Metrics aren't tasks: one query asks for many metrics at once.

Alert, skill, and function are everyday words for kinds of these. An [alert](concept/alerts.md) is a routine that sends a message when a condition turns true, a [skill](concept/skills.md) is a task written in plain English, and a [function](concept/functions.md) is a task written in Python. Until the glossary's _Today_ lines for skill and function are gone, each works as its own page says.

Two things apply to all ten. **State** is every version of every item, which Git keeps, and every run that changes something, waits, or is scheduled. **Coordination** is who can do what, who approves it, and within what limits: [access](concept/access.md), [approvals](concept/commands.md), and [drafts](concept/edit-lifecycle.md).

## Architecture

| Layer | Tech | Role |
|---|---|---|
| Surfaces | Web UI (React and Vite on a small Node server, shadcn), CLI, external MCP | Thin adapters over commands |
| Commands | TypeScript + TypeBox | One definition of every action, including role checks |
| Identity | Better Auth | Sign-in for the UI and OAuth for external MCP, with one set of roles and groups |
| Agent | Pi Durable | Chat, shared by everyone in it |
| Functions | Python (pandas, SciPy, statsmodels, scikit-learn) | Saved Python on governed data: ten for statistics that ship with Dipper, and the brand's own |
| AI models | pi-ai: my ChatGPT subscription locally; for clients, DeepSeek on Fireworks, Claude on the Anthropic API, or any provider an admin adds that takes OpenAI's or Anthropic's request format | The in-app agent's AI model, metered against monthly caps for the workspace and each person |
| Semantic layer | Cube | Metrics, joins, result cache, and each metric's definition |
| Transform | Client's existing tables or dbt Core | dbt projects Dipper manages use plain SQL for staging and marts |
| Ingestion | Client's loaders or Dipper Connectors | Dipper Connectors loads and stages source data and publishes coverage |
| Warehouse | DuckLake, MotherDuck or Snowflake | Cube reads the client's warehouse; Acme uses DuckLake with DuckDB for compute |
| Local compute | DuckDB (native in Node) | Derived datasets in apps; the Home mirror |
| Rendering | Headless Chromium via Playwright | PDF and PNG exports |
| Secrets | A `.env` file per client, and keys admins enter, encrypted in the stack's data folder; never committed | Keys for the lake, sources, AI providers, and services, kept out of conversations |

## Spec files

Each part of the spec has its own file in [`concept/`](concept/).

| Area | File | What it covers |
|---|---|---|
| Core | [Command registry](concept/commands.md) | One typed definition per action, the `effects` flag, role checks, generated adapters |
| | [Agent runtime](concept/agent-runtime.md) | Pi Durable, the in-app and repo agents, untrusted content, `web.read`, constraints |
| | [Sandbox and code](concept/sandbox.md) | One execution model: commands as the only writes, code that calls them, what a run works out, isolation and limits |
| | [Functions](concept/functions.md) | Saved Python functions: where they live, what a run gets and returns, and who writes them |
| | [Connections](concept/connections.md) | Saved keys for outside APIs, how functions read and make changes through them, who may, the record, the keychain |
| | [Statistics](concept/statistics.md) | The ten functions Dipper ships, for trends, anomalies, differences, groups, what explains a change, and whether two tables agree |
| | [AI models and usage](concept/models-and-usage.md) | AI model providers and their keys, choosing models, metering, caps |
| | [Personal AI](concept/personal-ai.md) | Proposed: ChatGPT on a person's own plan in Dipper chat, workspace controls and support |
| Data | [Data stack](concept/data-stack.md) | Dipper Connectors, client dbt marts, Cube, and optional Dagster; freshness |
| | [Connectors](concept/connectors.md) | External loading and staging; adding an API source from the chat, with its key form and check |
| | [Metrics and dimensions](concept/metrics.md) | Definitions in the Cube model, targets, `discover`, who changes what, the Metrics page |
| | [Business context](concept/business-context.md) | Who can read each document, what Dipper always reads, how it finds the rest and follows corrections, private preferences and suggestions about repeated work |
| | [Skills](concept/skills.md) | Written methods for repeated jobs: the skill file, who writes them, how they run on every surface, built-in skills |
| | [The guide](concept/guide.md) | Public articles for people, which the agent reads too |
| | [Evals](concept/evals.md) | Checked questions I run from time to time: what they check, how they run, what a failing comparison means |
| Apps | [Datasets and inputs](concept/datasets.md) | Cube and derived datasets; typed inputs |
| | [Apps and hubs](concept/apps.md) | The app file, layout tree, governed components, hubs, archive, headless rendering, exports |
| | [Spreadsheet apps](concept/spreadsheets.md) | Workbooks, Ask Dipper, warehouse tabs, named ranges and review |
| | [Custom apps](concept/custom-apps.md) | Full-page bespoke UI, isolated runtime, shared app tables, on-demand Python, and host-owned approvals |
| | [Custom components](concept/custom-components.md) | A card in a grid app drawn by its own code, with the app's data, filters, and downloads |
| | [Custom code](concept/custom-code.md) | The packages, styles, and limits of the code in custom apps and components |
| | [Notebooks](concept/notebooks.md) | Deeper work over cubes, warehouse tables and Python: steps, how they run, who sees them |
| | [Slides](concept/slides.md) | Data-backed 16:9 slide decks, free canvas with typed elements, full-screen presenting, spatial comments, and PDF and PowerPoint files; what isn't built yet |
| | [Themes](concept/themes.md) | The palette, series colors, validation |
| | [Edit lifecycle](concept/edit-lifecycle.md) | Drafts, publish, drift, history |
| | [Access](concept/access.md) | Roles (viewer, editor, developer, admin), groups, `access.yaml`, column rules in Cube, Restricted and Workspace visibility |
| Surfaces | [Interface](concept/interface.md) | The top bar, search, home page, Apps page, app and hub menus, shared states, the look |
| | [Phone and PWA](concept/phone.md) | The three-tab phone companion (Pulse, Inbox, Chat), desktop link handoff, and baseline PWA |
| | [Chat](concept/chat.md) | The chat panel, kinds of agent action, answers, `ask`, metric hover cards, home page |
| | [Inbox](concept/inbox.md) | Routine reports, alerts, approval requests and receipts |
| | [Alerts](concept/alerts.md) | A routine's check on data: its SQL, schedules and the quiet period, sending, failed runs |
| | [Work](concept/work.md) | One durable record of what waits, repeats or changes something: who it runs as, who said yes, and how it ended. Inbox requests, routines and changes in a chat run on it |
| | [Routines](concept/routines.md) | A person's scheduled prompts and skills: recurring routine conversations, one-off follow-ups, quiet runs, rolling summaries, and target-scoped routine grants. A routine can also run one command or function without AI, and an admin or developer can hand one to the workspace |
| | [Settings](concept/settings.md) | Your account, and the workspace pages for admins, AI and API keys included |
| | [External MCP](concept/external-mcp.md) | Tools for Claude and ChatGPT, the command tools, API tokens, MCP Apps views |
| | [MCP servers](concept/mcp-servers.md) | Outside services whose tools the chat can use: what may run, signing in, shared keys, calling a tool |
| Operations | [Clients and hosting](concept/hosting.md) | One stack per client, auth, repos, client config |
| | [Privacy and retention](concept/privacy-and-retention.md) | PII flags and masking, the retention schedule |
| | [Logs and measurement](concept/measurement.md) | Errors, logs, and traces in the container's output; uptime and missed schedules; usage events; reading conversations |
| | [Client zero](concept/client-zero.md) | Acme, the made-up brand, and the DTC starter kit |

Guides for people who use Dipper or feed it data live in [`docs/`](docs/), starting with [Cube conventions](docs/cube-conventions.md), what Dipper asks of a Cube model, and [Dagster conventions](docs/dagster-conventions.md), what it asks of a stack's Dagster. The spec says how Dipper works and why; `docs/` says what to do.

## How Dipper grows

Each new feature is one self-contained piece of work: it is designed in the spec, built, and finished before the next one starts. The spec describes what is built, and a new feature joins it when it is designed.

### Roadmap

The [public roadmap](https://github.com/orgs/ask-dipper/projects/1/views/1) holds the features and their order. This section holds what the spec itself still owes.

#### Finish the send-out step

Two gaps stop a use like churn scores from working from end to end. Neither is designed or scheduled yet.

- **Keep a function's result in the warehouse,** on a schedule, so a score is a table like any other ([functions](concept/functions.md#later)).
- **Send a table's rows to another tool:** segments and scores to Klaviyo, conversions to Meta, and tags to Shopify. A [function](concept/connections.md#making-changes) does it today for up to 50 changes a run. A tool that takes many rows in one request, as Klaviyo and Meta do, fits in that. What is missing is sending only the rows that changed since the last run.

#### Work with an existing stack

These are planned checks and improvements, not prerequisites for using Dipper.

1. **Prove Dipper on tables a client already has.** Start with read-only access to an existing Snowflake reporting table. Without a local dbt project, Dipper Connectors, or Dagster, connect a client-supplied Cube model written by hand, answer a business question in chat, and save a dashboard. Check that both give the same number as the client's report and respect access rules. Document the setup and repeat it on a synthetic client.
2. **Make optional controls match the installation.** Test the app and chat with no loads connected, a client's own tagged Dagster job, and the standard Dipper Connectors stack. Offer only actions the connection supports and the person may take. An absent integration needs no setup warning; a broken connection still needs a clear error.
3. **Prove independent adoption.** Connect a client's own refresh job without installing Dipper Connectors. Let a developer start it and follow the run, without offering schedule changes the job doesn't support. For a start-only connection, verify the app and CLI both refuse unauthorized `load.schedule` and `run.cancel` requests. Disconnect it and verify the same reports still work without changing the Cube files.
4. **Prove model portability.** Run the client's model in a separate Cube deployment against the same tables. Compare a filtered metric and a joined breakdown, verify group restrictions and test the same personal field with and without the `pii` permission, and document what must move besides the [model files](concept/metrics.md#portability).

## Open questions

- **[AI models and usage](concept/models-and-usage.md):** which AI model to suggest as each client's primary, after measuring cost and feedback on the first brand.
- **[Sandbox](concept/sandbox.md#open-questions) and [API sources](concept/connectors.md#open-questions):** who stages a custom pipe, the kernel sandbox, and the rest listed there.

## Deferred

Set aside on purpose. Each could become a feature later, designed then:

- **Other brands:** a second brand, the connector library and its OAuth relay, the Shopify App Store app, trials, plans, pricing, the marketing site, and hosted servers.
- **More data sources:** files from chat as data (an image pasted into the chat is only looked at, see [chat](concept/chat.md#images)), provisional data and its promotion, source and change requests, Shopify webhooks, and pushed data.
- **More for the sandbox:** scripts in skills, SQL of the agent's own beyond derived datasets and a developer's [warehouse queries](concept/data-stack.md#querying-the-warehouse), and model change proposals ([sandbox](concept/sandbox.md)).
- **More for routines, and Slack:** reports, data-health alerts, chatting in Slack, Slack for [alerts](concept/alerts.md) and Slack and email for [routines](concept/routines.md) (with other recipients and shared Slack channels).
- **More for alerts:** a metric's target as a threshold in the alert form, the form's options to repeat, expire, and say when it clears, and a new alert from the Routines page ([alerts](concept/alerts.md)).
- **More for components:** MCP datasets and agent-made themes.
- **Saved scenarios and the planner app,** and the `table` input.
- **Workspace admin pages:** Approvals, Privacy, and the audit log, with retention jobs and client exit.
- **Checked questions from brands:** editors pin a question and its expected answer, rerun after each AI model change.
- **Push notifications and desktop-only pages on phones.** Phones get the three-tab companion ([Phone and PWA](concept/phone.md)); Web Push notifications and viewing full apps, hubs, Data, or Settings on phones are deferred. People can also connect and use Dipper in Claude or ChatGPT through [external MCP](concept/external-mcp.md).
- **Goals:** goals with progress and smaller goals inside them. Targets on metrics, such as a budget, cover plans ([metrics](concept/metrics.md#metrics)).
- **Attribution:** Dipper shows the conversions and attributed revenue that ad platforms, Klaviyo, and Postscript report, and builds no attribution or incrementality model of its own.
- **Other store platforms and marketplaces.**
- **Command result envelope:** the shape of results and errors, and how changes to existing tools stay compatible with ChatGPT's fixed tool list.
- **App file migrations:** how older app files are rewritten when a schema change breaks them.
