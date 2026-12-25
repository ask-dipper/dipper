# Dipper glossary

The words Dipper uses for its own concepts, one word per concept. Use these in the spec, code,
and conversation. The [spec](CONCEPT.md) says how each thing works; this file only says what it
is. Code may keep a library's own word, such as Pi Durable's "task", inside the package that uses it.

## Concepts

The eleven things everything else in Dipper is made of. Where Dipper doesn't work this way yet, a
_Today_ line says how it works now and which issue changes it. Each issue deletes its own part.

**Dataset**:
Rows with known columns, and what produces them. It may have no rows. Inside an app it has a name that components use.
_Not_: a warehouse table, or the schema a load writes to, which is always a "raw dataset"
_Avoid_: data source, bare "model"
_Today_: a Cube query, or a result worked out from other datasets with SQL or Python, inside one app

**Metric**:
A governed Cube measure: one agreed definition of a number, written beside its calculation. People read it for the dates, filters, and dimensions its cube allows.
_Not_: one number, which is the metric's value, or a task
_Avoid_: KPI; using "metric" for a dimension

**Task**:
One thing Dipper can do, with set inputs and a set output: a command, a function, a tool a connector offers, or a request to an agent and its answer. A query is a command, and a skill is a saved request.
_Not_: one time it was done, which is a run, or several steps, which are a workflow
_Avoid_: job (the data stack's word), bare "tool" (what an AI model calls), action
_Today_: each kind describes itself in its own way (#926). A connector's tools all go through one command, `mcp.call` (#935)

**Workflow**:
Tasks joined together, so one can use another's result. Each is a **step**. A workflow has inputs and an output of its own, so it can go anywhere a task can.
_Not_: when it runs, which is a routine; a chat's plan; a GitHub Actions workflow, which is always named
_Avoid_: pipeline, automation, playbook
_Today_: its steps run one after another, with no branches and no loops ([workflows](concept/workflows.md#not-built-yet))

**Run**:
One time a task, a workflow, or a job in the data stack was done, is being done, or is waiting to be. It says what started it, how it ended, and who it ran as. A load on its own schedule runs as no one.
_Not_: what was run, which is the task, workflow, or job
_Avoid_: job (for one time it ran), execution
_Today_: Dipper keeps one record of the work it does or waits to do ([work](concept/work.md)), for Inbox requests, routines, alerts, workflows, orders, and what a person allows in chat. Dagster keeps the data stack's runs, which the `run.*` commands read

**Routine**:
A person's task or workflow with its inputs and a **trigger**: a time, a coworker's message, new data, or a condition turning true. It runs as that person. A one-off runs once. Active, paused, or completed.
_Not_: always an agent, or always on a clock. A load's schedule belongs to the load
_Avoid_: cron job, scheduled task, automation (as a noun)
_Today_: a prompt or skill in a private chat, or one command, function or workflow without AI, on a time, a message, or an alert that turns true

**Connector**:
An outside system Dipper connects to, such as Shopify or a helpdesk, with its key or sign-in and whatever brings in its data or its tools. It can add datasets, tasks, or both.
_Not_: its pipe or its MCP server alone, which are parts of it; the warehouse, Cube, or Dagster; an AI provider
_Avoid_: integration, app
_Today_: those that load data are on the Data health page, those with tools are MCP servers in Settings, and a pipe of the client's own belongs to no connector (#935)

**Component**:
One block in an app's layout. Most show a dataset, and one can start a run. Governed components ship with Dipper.
_Not_: where a calculation lives, which is a dataset or a metric
_Avoid_: widget, tile, card (for the block itself)
_Today_: a component runs only what it needs to show itself. A custom app, which draws its own page, can run its functions and ask to run five commands (#934)

**App**:
A page people open to read and work with data: a dashboard, document, spreadsheet, or custom app. Bare "app" always means this; third-party apps are always named (Shopify app, GitHub App, MCP Apps view).
_Not_: Home, which is each person's own page, or a workflow
_Avoid_: dashboard as a synonym (a dashboard is one kind of app), report, board

**Conversation**:
Where people and Dipper talk, start runs, and approve them. A **chat** is private to one person. A thread is shared with the people in it.
_Not_: a run, though one can start or wait there
_Avoid_: session; "thread" for a chat, in anything people read in Dipper
_Today_: the `conversation.*` commands cover chats, and `inbox.*` covers threads (#936)

**Context**:
What Dipper knows and reads before it acts: terms, events, the brand context, and Dipper's own agent guides.
_Not_: a permission or a rule, or what an AI model can hold at once, which is its "context window"
_Avoid_: memory, knowledge base, profile
_Today_: each has its own commands, and `context.*` covers only the brand context (#937)

## Customers and people

**Brand**:
A business that sells on Shopify. Say "store" only for its Shopify store.
_Avoid_: merchant, shop

**Client**:
A brand as Dipper's customer, with its own workspace and client repo.
_Avoid_: customer, tenant, account

**First brand**:
The real brand that informed Dipper's initial design, distinct from Acme.
_Avoid_: pilot, client zero

**Client zero**:
Acme, the made-up brand used for tests, local development, and demos. A generator gives it
realistic history.
_Avoid_: demo brand, test client

**Stack**:
The running services that serve one client's Dipper workspace.
_Avoid_: instance, deployment, environment

**Workspace**:
Everything one client's people share in Dipper: its apps, hubs, definitions, and settings.
Always say "Slack workspace" or "ChatGPT workspace" for theirs.
_Avoid_: org, team

**Person**:
Someone who can sign in to a client's Dipper, listed in `access.yaml`.
_Avoid_: user, member, caller

**Role**:
What a person can do: viewer, editor, or developer.
_Avoid_: using "role" for what a component needs

**Admin**:
A flag on a person, with any role, that lets them manage people, groups, which groups see a cube, and the workspace's settings, such as its keys, AI models, and spending limits. It builds nothing: sources, loads, dbt models, cubes, and metrics take the developer role.
_Avoid_: admin role

**Support account**:
My own account in a client's Dipper, a person marked `support: true` in `access.yaml`. The flag allows two things more than the account's role and groups do: filing feedback about Dipper in chat with `feedback.file` (as developers and admins can), and building what a developer builds in the Cube model, the client's dbt models, and pipes, whatever the account's role. A support account is never an admin.
_Avoid_: super admin, support role, owner

**Group**:
A named set of people that an app is shared with. Being in one of its groups is all it takes to open it. A group can carry scopes, which everyone in it then holds.
_Avoid_: team, segment; "member" except as "member of a group"

**Scope**:
A kind of sensitive data, such as `pii` or `profitability`, that a person holds directly or through a group. It decides which values they see inside what they can open, and never opens an app.
_Avoid_: attribute, permission, entitlement; using "group" for one

**Visibility**:
Who can open an app: Restricted (its groups) or Workspace (everyone).
_Avoid_: sharing, privacy

## Definitions

**Dimension**:
A governed Cube attribute that groups or filters metrics, such as channel or order date.
_Avoid_: calling it a metric

**Segment**:
A filter saved in the Cube model under a name, such as orders from returning customers.
_Avoid_: using "segment" for a group

**Term**:
A business word the brand uses that has no data behind it yet, kept in `terms.yml`.
_Avoid_: concept, placeholder metric

**Event**:
Something that happened or will happen to the brand on given dates, such as a sale or a launch.
A sale event is a "promotion event".
_Avoid_: annotation, campaign

**Brand context**:
A short written description of the brand and how its team talks, in `context.md`.
_Avoid_: memory, profile, system prompt

**Cube model**:
The client's governed definitions and calculations in Cube.
_Avoid_: bare "model", semantic model, ontology

**dbt model**:
One transformation in the client's dbt project.
_Avoid_: bare "model"

**Mart**:
A dbt model built for reporting, which a cube can read. Dipper knows a mart from the dbt project's YAML, never from the warehouse.
_Avoid_: table (for what Dipper lists), dataset (for the model itself)

**Calendar cube**:
The cube named `calendar` in every client's Cube model, with one row per day. Dipper writes it, and joins each cube that has a date to it, so two cubes counted by day can be read together and people can group by day of week.
_Avoid_: date dimension, date spine, dim_date

**dbt snapshot**:
A table in the client's dbt project that keeps one row for each version of a record, such as a SKU's category over time, with the times each version was seen. Its history starts when it is first built and exists nowhere else.
_Avoid_: history table, SCD (in what people read), snapshot (for a load that reads its source whole)

**dbt seed**:
A small table someone hands Dipper as CSV to keep for later, committed to the client's dbt project and changed by replacing the whole file or by adding or correcting one row. Company data people keep editing belongs in a Google Sheet load instead.
_Avoid_: upload, lookup table, dataset

**AI model**:
The language model behind the agent, such as Claude or DeepSeek.
_Avoid_: bare "model", LLM

**AI provider**:
A service that runs AI models for Dipper, such as Anthropic. Dipper comes with several. A **custom provider** is one an admin adds by its base URL.
_Avoid_: vendor, bare "provider" where a data source could be meant

## Data

**Lake**:
A client's DuckLake store.
_Avoid_: database, warehouse (for a single lake)

**Dipper Connectors**:
Dipper’s standard library of **pipes** and staging models for bringing data from outside tools into a warehouse.

**Pipe**:
The part of a connector that loads its data into the warehouse: code from **Dipper Connectors**, or one client's own. People who aren't developers don't need this word. They build, test, and turn on a connector.
_Avoid_: pipeline, integration, sync

**Load**:
A job for bringing source data into the warehouse. When external job control is connected, Dipper can list and start jobs marked as safe to run by hand.
_Avoid_: job, sync, refresh (for the job itself)

**History load**:
A load of a load's past days, a few days a run, started from Dipper or Dagster. In Dagster it is a backfill of the load's job.
_Avoid_: backfill (in what people read), import

**Followed run**:
A run that the in-app agent started, which Dipper watches for its conversation. When it ends, Dipper tells the conversation and the agent carries on.
_Avoid_: subscription, watch, listener

**Source coverage cutoff**:
The time up to which a source's data is known to be complete.
_Avoid_: last run time, newest row time

**Governed**:
Defined in the Cube model or the governed component library, and so trusted on every surface.
_Avoid_: official, certified, modeled (for components)

**Analysis**:
A result computed by code beyond a query, labeled Analysis: a function, or a script in the sandbox.
_Avoid_: calling a function's results governed

**Function**:
A task written in Python: it takes data and returns data in a known shape. One Dipper ships, one the workspace shares, or one app's own.
_Avoid_: statistic, method, stats command
_Today_: described apart from commands (#926)

## Apps

**Workbook**:
The sheets in one spreadsheet app. Each sheet has a tab. A warehouse tab shows the read-only result of a saved dataset.

**Custom app**:
A full-page app built with custom React/TypeScript/JavaScript code from the [packages Dipper supplies](concept/custom-code.md), running in a sandboxed iframe with governed Cube reads, optional Dipper-managed operational tables, on-demand Python functions, and host-owned approvals.

**Named range**:
A name that formulas can use to refer to a block of cells in a workbook.

**Hub**:
A window over apps, shown as tabs with shared filters. It has no visibility, draft, or owner of its own.
_Avoid_: folder, collection, workspace

**Folder**:
A name that apps share, which lists them together on the Apps page. It has no permissions of its own: a person sees it when they can see an app in it.
_Avoid_: hub (a page with tabs and shared filters), collection

**Dynamic summary**:
A component whose text an AI model writes from an app's other components, on a schedule or when the data changes. The app keeps its instructions, not the text.
_Avoid_: AI summary, briefing, insight

**Query**:
An unnamed, one-off request for governed data, from chat, the CLI, or MCP.
_Avoid_: using "query" for a dataset

**Input**:
A typed value something needs before it runs. An app's input is a control on the page, such as a date filter. A skill's input is a question it asks first.
_Avoid_: argument, parameter, variable

**Custom component**:
A component drawn by code written for one app. Dipper runs its datasets, passes it the results, and owns the card around it. The data it receives is governed; what its code works out from that data isn't.
_Avoid_: widget, plugin, custom app (which fills the whole page)

**Reference line**:
A line across a chart at a preset value, or at the average or median of what it draws. It is horizontal, or on a scatter plot's x axis, vertical.
_Avoid_: annotation, goal line, threshold

**Trendline**:
One line through a scatter plot's points that shows how y moves with x: linear, logarithmic, exponential, or a moving average.
_Avoid_: regression line, line of best fit, trend line

**Sparkline**:
A small line of a metric over the dates its number covers, under a number tile on Home or a KPI that sets `sparkline`, dashed beneath for the comparison. It has no axes or labels.
_Avoid_: trend, trendline (for this line)

**Home mirror**:
The copy of Home's number tiles the web server keeps, each as Cube last answered it, so opening Home doesn't query the warehouse. It refreshes on the schedule `home.refresh` names.
_Avoid_: cache, pre-aggregation, snapshot

**Sketch**:
An app that shows the shape of a page without its data: components bound to placeholders, with callouts, under a Sketch badge. It becomes the real app as its components are promoted.
_Avoid_: mockup, wireframe, prototype (for the app)

**Placeholder**:
What a sketch's component draws in place of data: its kind's shape in a faint hatch, with labels and no numbers. `wants` names the metrics it will show.

**Gap**:
A placeholder whose wanted metric the model doesn't have yet. It can't be promoted until the metric exists.

**Callout**:
A note pinned to a sketch's component or page. Callouts leave when the sketch is promoted.
_Avoid_: annotation, comment (for the note itself)

**Promote**:
Turn a placeholder into a real component, with a dataset and a query.

**Section**:
A component that heads the components below it: a title over a line across the page.
_Avoid_: divider, heading, separator (for the component)

## Inbox

**Inbox**
Where a person receives routine reports and questions, alerts and messages from coworkers. Read and Done states belong to each reader.

**Thread**
A conversation shared with the people named in it. A mention of **@Dipper** asks for a reply that everyone in it can see.
_Avoid_: chat, which is private

**Request**
A question or exact action for one person in a thread. They can take a question themselves or ask Dipper privately. A command needs their explicit approval. They can decline either kind of request.

**Permission to send**
A person's choice to let Dipper message particular coworkers without asking in their chats or in one routine.

## Alerts

**Alert**:
The everyday word for a routine that sends its owner a message when a condition turns true. Active, paused,
or expired. A warning about Dipper's own health is a line in the server's log, never an Alert.
_Avoid_: notification, monitor, subscription
_Today_: separate from routines, with its own schedule, runs, and `alert.*` commands (#929)

**Check**:
An alert's SQL and its `triggered` result. It is how an alert works out its condition.
_Avoid_: rule

**Threshold**:
A number a person types into an alert. A target is always a measure in the Cube model.
_Avoid_: target, goal, limit (for a typed number)

**Channel**:
Where an alert's message goes. Choose Inbox, email or both.
_Avoid_: destination, integration. A Slack channel is always "Slack channel"

**Quiet period**:
The workspace's hours when no check runs.
_Avoid_: quiet hours, snooze, do not disturb

## Routines

**Approval mode**:
A conversation's setting for writes that ask first: Manual asks every time, Auto skips the question when the person's own messages already asked for the change, and Approve all runs them without asking. Commands that always ask still ask in every mode.
_Avoid_: auto-approve, YOLO mode, trust level

**Routine grant**:
A person's standing permission allowing one specific routine to run an eligible command against a specific target without asking again.
_Avoid_: allow always (as a global setting), permission override

**Quiet run**:
A recurring routine run that found nothing noteworthy to report, recorded with its summary under a collapsed divider and without marking the conversation unread.

## Rules and orders

**Rule**:
What the company lets happen in its name without a question, whose yes it needs, or what never may. It is about one command, and admins write it.
_Not_: a person's access, which says what they may do at all; an approval mode, which is one person's setting for their own chat; an alert's condition
_Avoid_: policy, guardrail, workflow approval

**Order**:
How many of one product to buy from a supplier, with the reason. Each change is a new **version**. It is open, waiting for a yes, sent, or decided against.
_Not_: what a customer bought, which is always a "customer order" where both could be meant
_Avoid_: purchase order, PO, replenishment

## Changes

**Draft**:
An unpublished change in the client repo. An **app draft** is an op log shared by every editor who can edit the app; a **versioned draft** holds a candidate definition for a metric, segment, dimension, cube, Cube view, cube access, dbt model, pipe, or function.
_Avoid_: work in progress, unsaved changes

**Publish**:
Committing a draft or other change to the client repo so everyone sees it.
_Avoid_: save, deploy

**Draft version**:
A count of the changes made to a draft. A change or publish that names an older count is refused,
so nothing unread is overwritten or published.
_Avoid_: using it for a published version in History

**Drift**:
The published file changed outside Dipper while a draft of it was open. Publishing replaces those
changes with the draft.
_Avoid_: conflict, which names a change refused because the draft changed since it was read

**Hand edit**:
A change an editor makes to how a component reads by clicking on the page, such as a new title or
number format, instead of asking the agent.
_Avoid_: manual edit, inline edit, override

**Proposal**:
A change the agent prepares for a person to accept, such as a correction to a definition.
_Avoid_: suggestion

## Agent

**Thinking level**:
How much reasoning the AI model uses before it answers. Anyone can choose a supported level for their conversation. This is separate from Speed. The agent can change it until the person's next message, unless the person chose it.

**Primary model**:
The AI model a client's conversations run on. The app calls it the regular model.
_Avoid_: default model, which is the one Dipper uses when nobody chose

**Fast model**:
A client's cheaper AI model. It writes dynamic summaries, and answers conversations whose first message routing judged simple.
_Avoid_: small model, cheap model (as a name); Fast, which is a Speed

**Routing**:
Choosing, on the first message of a new conversation, whether it runs on the primary or the fast model. The choice holds for the conversation.

**Spending limit**:
The AI model cost in a month at which new runs stop, for the workspace or for one person. The config file calls the workspace's `ceiling`.
_Avoid_: quota, budget; fair use, above which runs go on

**Host key**:
An AI key that whoever hosts Dipper sets in the server's environment. Only they can change or remove it. An admin can use the workspace's own key instead.
_Avoid_: server key, default key

**Host limit**:
What the host keys may cost in a month, set by the host in `DIPPER_AI_HOST_LIMIT`. No command or page changes it. It is separate from the workspace's spending limit.
_Avoid_: ceiling, workspace limit

**Speed**:
How soon a Developer asks the provider to answer a conversation on local Codex: Standard, Fast (the provider’s priority service), or Ultrafast on the models that offer it where `DIPPER_ULTRAFAST` turns it on. It does not change the thinking level, switch models, or bypass usage caps.

**Phrase**:
A few exact ways to ask for one cheap thing, such as "dark mode", that Dipper settles itself with a read command and a fixed reply, without the AI model. Anything said another way goes to the AI model.
_Avoid_: route, intent, shortcut, fast path

**Command set**:
Some command groups and the agent's rules for them, such as the app commands with the rules for changing an app. Each set is its own section of the prompt.
_Avoid_: tool group, toolset

**Starter**:
A question an empty chat offers to press instead of typing, which shows one thing the chat can do.
_Avoid_: suggestion, tip, prompt

**Plan**:
The steps of a longer piece of work, which the agent writes in the chat as a checklist and keeps current. Each step is not started, in progress, done, failed, or waiting on the person. It belongs to one chat and can't be run again.
_Avoid_: workflow, task list, to-do list, checklist as a name

**Agent guide**:
Dipper's instructions for how to do a kind of work well across brands. The agent consults them as needed, including while running a **skill**.
_Avoid_: task guide, hidden skill, system skill

**MCP server**:
The part of a connector that offers its tools to Dipper's chat, such as a helpdesk's or a mailbox's, added in `mcp.yaml`. It loads no data into the warehouse. Not the **external MCP**, which is Dipper's own server.
_Avoid_: integration, plugin, app

**External MCP**:
Dipper's own MCP server, at `/mcp`, through which Claude, ChatGPT, and other MCP clients use Dipper.
_Avoid_: MCP server (as a name for it)

**Skill**:
A task written in plain English: a method the agent follows when someone asks for a job the brand repeats.
_Avoid_: playbook, template, recipe

**Built-in skill**:
A skill that ships with Dipper and works on any brand's model. A client can switch one off, or replace it with a skill of its own by the same name. The other kind is a client skill, in the client repo.
_Avoid_: starter skill, default skill, system skill, plugin

**Sandbox**:
A shut-in place where code the agent writes runs once, with no network or secrets, and changes the workspace only by calling commands as the person.
_Avoid_: code interpreter, runtime, VM

