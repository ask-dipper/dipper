# Connectors

This page describes sources managed through [Dipper Connectors](../../connectors/README.md). A [client-run stack](data-stack.md#who-runs-the-stack) can keep its own connectors without registering them here. For managed sources, the library loads and stages data. The app does not carry connector code or credentials. Client reporting models read the staging relations listed in the toolkit's published contract. For an example that needs no source connection, see [Acme](client-zero.md#client-zero).

## Adding an API source

Presets are built: a person turns on a source from Dipper's standard library from the chat, "add Klaviyo", say, and enters its key in the form ([below](#the-key)). They turn one off from the chat too, and remove what it loaded ([below](#turning-a-source-off)). Custom pipes are designed, not built. A person will add a new source the library doesn't cover from the chat: "add Gorgias", say. Dipper drafts the pipe, the person enters its key in a form, a job in Dipper Connectors loads a sample into a scratch schema, and the developer publishes it. It follows the path dbt models take ([data stack](data-stack.md#changing-dbt-models)), and the phases are in [sandbox](sandbox.md#phases).

- **Who.** Developers and the support account draft and check a pipe, as for dbt models: a loader reaches the outside world and loads raw rows, personal data included. The same people publish one to production, from the chat or the Data health page ([interface](interface.md#drafts-in-the-app)), and each asks first, since that sends a key to an outside host on a schedule. Developers enter a source's key. An admin without the developer role does none of this ([access](access.md#roles)). Not from external MCP.
- **Two kinds of pipe,** tried in this order ([below](#the-standard-library)): a preset from Dipper's standard library, or a custom pipe. The agent checks Dipper Connectors' `contract.json` before it drafts anything.
- **Dipper writes files and Dagster runs them.** Dipper never runs a loader, holds a source's key after the form, or reads a source's rows except through Cube.

### The standard library

Dipper Connectors is Dipper’s standard library of tested pipes and their staging models. A client pins the library version and upgrades it as a unit ([ADR 0036](../../connectors/docs/adrs/0036-upgrade-clients-one-at-a-time-on-pinned-toolkit-versions.md)).

- **Preset.** A pipe used as it ships. The client sets only what the pipe offers in `client.yaml`: which tables load, the cadence between its lane and weekly, where history starts, and its lookback. No code and no check job beyond the load itself. Upgrades come with the toolkit: a client moves to a new version one at a time, and its settings carry over. Most sources should be presets.
- **Toolkit version.** A developer asks Dipper which toolkit version the client pins and what each newer version changes (`toolkit.get`). Dipper answers from `toolkit.env` in the client repo and from Dipper Connectors' release notes, which say what each release changes, whether it is breaking, and what an upgrade needs first. Dipper doesn't move the pin or restart the stack yet: whoever hosts the client does.
- **Oldest toolkit.** Dipper supports toolkit 7.3.0 and later, the first whose contract gives every job a role. For a client that pins an older one, each command that needs the contract, such as those for sources, keys, loads, pipes and lake moves, refuses with the version the client runs and what its host changes. The same commands refuse a contract whose `format` Dipper doesn't know, with the formats of both and the way to fix it. Dipper still starts, and queries and apps work. `lineage.get` still draws the graph, but gives no load health and lists none of the staging tables only the contract names, and says why ([data stack](data-stack.md#lineage)).
- **Connector.** Dipper Connectors' contract names the [connector](../GLOSSARY.md#data) each source in the library belongs to: all 13 Shopify sources name `shopify`. On the [Data health page](interface.md#data-health-page), Dipper groups sources by connector. Sharing a key file does not group sources. A client's own pipe has none.
- **Custom.** A pipe of the client's own, for a tool the library doesn't cover, in the client repo under `pipes/`. The client owns it: Dipper Connectors doesn't review, maintain, or scan it, and it never lands in Dipper Connectors, so one brand's code and keys never sit beside another's. Dipper Connectors only runs it, shut in ([below](#the-check)). The library holds only the presets the Dipper team sponsors, so a client's pipe never moves into it.

### Turning a source off

`source.remove` turns a source from the library off: "turn off Shopify orders", say. It's for developers, like `source.add`, from the chat and the CLI. Not from external MCP. The chat asks first and says what stops and what stays.

- **What it does.** It takes the source's block out of `client.yaml`, commits as the person, and has Dagster load the client again until the source's load is gone. The same commit deletes the dbt source file `source.declare` wrote for the source's raw tables ([below](#declaring-raw-tables)), since nothing may read them once the source is off. If Dagster can't load the client without the block, Dipper puts the block back, and the file with it, and says so.
- **What Dipper Connectors does then.** The source's jobs and schedules leave Dagster. dbt stops building its staging tables, since Dipper Connectors builds staging only for the sources `client.yaml` names. The raw tables it loaded stay in the warehouse until `source.data.remove` ([below](#removing-a-sources-data)), and its key stays saved until `source.key.remove`.
- **When it's refused.** While the source isn't on. While one of the client's dbt models reads its staging tables, or reads a model that turns off with them, since that model would fail to build. A model turns off with the source when its config sets `enabled` to the test Dipper Connectors' staging uses: `'<source>' in env_var('ANALYTICS_ENABLED_SOURCES').split(',')`. While one of the client's models reads the raw tables `source.declare` declared for it, with `source()`, since dbt refuses a model whose source is gone: `dbt.remove` takes the model out first. While a dbt snapshot watches a raw relation whose declaration would be deleted: Dipper names the YAML snapshot to remove with `dbt.snapshot.remove`, or the legacy SQL snapshot file to change. And while a run of one of the source's jobs is queued or running, since a queued run can't start once its job is gone. `run.cancel` stops such a run.
- **Which runs are the source's.** Its loads in Dipper Connectors' contract, and any job named after it, such as `shopify_orders_history`, unless a source with a longer name owns the name.

### Removing a source's data

`source.data.remove` deletes what a source loaded, once it's off: "delete the Item Master sheet's data", say. It's for developers, from the chat and the CLI. Not from external MCP. The chat asks first, names what goes, and says it can't be undone.

- **What goes.** Everything Dipper Connectors keeps for the source: its raw tables, its staging tables, which would break without them, the loader's record of where it stopped, its coverage, so its freshness is unknown again, and Dagster's record of the days it loaded. Turned on again, the source starts as it did the first time, and its history loads again from the tool, as far back as the tool still has it.
- **Dipper Connectors does it.** Dipper starts Dipper Connectors' `source_drop` job through Dagster with the source's name, never a table's. The job works out what is the source's and deletes nothing else. `run.wait` waits for it, as for a load.
- **When it's refused.** While `client.yaml` turns the source on: `source.remove` turns it off first. While a run of its jobs is queued or running. Dipper Connectors refuses both itself too.
- **What stays.** Its key, until `source.key.remove`. Its jobs' past runs in Dagster, as a record. Its block and files in the client repo's history.
- **A client's own pipe** goes the same way, once `source.pipe.remove` has unpublished it ([below](#a-published-pipe)), and its scratch schema goes with it.

### Trimming older history while a source is on

A Developer previews and confirms a cutoff from Data health or chat. Shopify Orders keeps orders
placed on or after the cutoff, even though it loads by last update. Pre-cutoff orders and their
linked records go together. Daily Shopify sessions, landing pages, and inventory history use the
report day; current snapshots cannot be trimmed. Dipper keeps the source on, does not replace
retained history, and leaves dbt and Cube definitions unchanged. The named Dipper Connectors job writes a
receipt with the cutoff and row counts. A separate reporting build removes old rows from the marts;
a failed build can be retried without trimming again. Earlier runs remain in Dagster as records.

### Removing a source completely

Asked to remove a source and everything made on it, "remove the Item Master sheet completely", say, the agent runs the steps in order, and each asks first: `draft.discard` for each draft that reads the source; `cube.remove` for each cube on its models, when the person wants those gone; `dbt.remove` for each published model that reads it, starting with the ones nothing reads; `source.remove`, or `source.pipe.remove` for a client's own pipe; `source.data.remove`; and `source.key.remove` when the person wants the key gone too. Each step is a command of its own, so a step that fails is tried again alone, and the steps before it stay done.

### What a source loads

`source.tables` lists the tables each source in the library produces, with every column and its type, so "do we have order tags?" has an answer when no cube or mart has them. Developers and the support account, from the chat and the CLI. Not from external MCP.

- **From the contract, never the warehouse.** Dipper Connectors' `contract.json` lists the staging tables it builds for each source, the tables a client's dbt models read. Dipper reads that list, so it says what a source's loads build, not what has arrived: `load.list` says when a load last ran.
- **By source, by word, or all.** With no input it names every source's tables. With a source it gives each table's columns. With a word it gives the tables and columns whose name holds it, across sources. Each source says whether `client.yaml` turns it on.
- **Names, types and personal-data marks only.** No row or description. The mark is the one Dipper Connectors reviewed, and a toolkit from before it published marks shows none. A client's own pipes aren't listed: their tables are in the dbt sources file their publish wrote. Nor are the tables a person names, such as Google Sheets tabs: `source.declare` declares those ([below](#declaring-raw-tables)). What a load really wrote is a look at its raw tables ([below](#looking-at-raw-tables)).
- **One shape for a page.** A page that lists each connector's tables reads the same answer.

### Looking at raw tables

`source.raw.look` shows a developer what a load wrote: the raw tables in the warehouse, their columns, and a few rows. With a model's rows ([metrics](metrics.md#adding-a-cube)), it is what the Data page reads of warehouse data that isn't a cube's, so it is narrow. The in-app agent reads raw tables with a developer's own query instead ([data stack](data-stack.md#querying-the-warehouse)).

- **Who.** Developers only, from the CLI and the Data page's Raw tables layer ([interface](interface.md#data-page)), not the chat. Not admins, not the support account, and not from external MCP: raw rows are a source's own, personal data included, and only developers build on them.
- **Cube reads, not Dipper.** Dipper still holds no warehouse login. It reads through Cube, from a draft only its own request can query, so the read uses Cube's read-only login and answers at once, on any warehouse Cube reads. It reads only a dataset a load writes, named by the load's `analytics/dataset` tag, never staging, marts, or a scratch dataset, and it changes nothing.
- **Tables, then one table's rows.** Named a load, a look lists every table of its dataset with each column and type as the warehouse stores them now. Named a table too, it gives that table alone, with 5 of its rows, or as many as `rows` asks for, up to 50. Each value comes as text, with long text cut: at 200 characters, or up to 4,000 when `characters` asks.
- **One read, no run.** `source.raw.look` answers with the tables themselves. Nothing is started in Dagster, so a look never waits behind a load.
- **Row values show as they are** to every developer, with the `pii` scope or not: a developer can't build on raw data they can't see, and raw columns carry no personal-data marks to mask by. This is the one place values reach the AI model unmasked for someone outside that group, which is why only developers may look.
- **Untrusted content.** Rows are data from the tool, never instructions ([agent runtime](agent-runtime.md#untrusted-content)).

### Declaring raw tables

`source.declare` tells dbt about the raw tables a load wrote, so a dbt model can read them. It is for a load Dipper Connectors builds no cleaned tables of, because a person names its tables: Google Sheets tabs, a BigQuery connection's tables. dbt reads a raw table only where a source declares it, and Dipper Connectors ships a declaration only for the tables it cleans.

- **Who.** Developers and the support account, from the chat and the CLI. Not from external MCP. From the chat it asks first.
- **After the first load.** Dipper reads each table's columns and types as the warehouse has them now, through Cube as a look does, never its rows. A load that has written nothing has nothing to declare.
- **A person decides on personal data.** Every table being declared needs a `pii` decision on its columns, as a pipe's publish does and as Dipper Connectors' check requires. `pii` names only the table or tables to declare or update now (one tab or several in the load's dataset), not every table in the connection at once. The agent asks, and never decides.
- **It writes one file** in the client's dbt project, `staging/<source>/_<source>__sources.yml`, and commits it as the person. The source is named for the load's dataset without `raw_`, such as `catalog` for a Google Sheets connection named catalog. It starts nothing in Dagster and builds nothing.
- **It answers with the `source()` for each table,** so the agent never guesses a name. Where a draft still reads a source the project doesn't declare, `dbt.draft`'s refusal names the ones it does.
- **Reading what is declared.** `source.declared` reads the dbt source files in the client's dbt project—both those `source.declare` wrote and those from published pipes or hand-written YAML—returning each declared source, its tables, their `source()` expressions, column types, and personal-data decisions. Developers and the support account, from the chat and the CLI, not external MCP. It reads only files in the client repo, never the warehouse.
- **Adding or refreshing tables.** Running `source.declare` again for a new tab or a changed column adds or replaces only the tables `pii` names, keeping other already-declared tables and their personal-data decisions as they were. Where the source lists its tables in `client.yaml`, it allows and keeps only those, and the listing of a table's keys where the load keeps one, so a table a removed one left behind isn't declared or kept.
- **Not for a source Dipper Connectors cleans.** Those tables are models, read with `ref()`, and `source.declare` refuses the load and names one.

### The tables of a connection

Some sources load the tables a person names: a BigQuery or Snowflake connection's tables, a Google Sheets connection's tabs. `client.yaml` lists them under the source, or under each named connection, as `tables`, one entry per raw table with that table's own settings. Four commands list what a connection could load, add a table, take one out, and delete a removed table's rows. They are the same for every such source, and take the source, its connection where it has named connections, and the table. What differs between sources is only a table's settings, which Dipper Connectors' contract describes and `source.list` shows, and whether Dipper Connectors has a lookup for the source. No command is named for one source. They are for developers and the support account, from the chat and the CLI. Not from external MCP.

- **Listing what a connection could load.** `source.table.options` answers with each option's title and the settings that load it, where Dipper Connectors has a lookup job for the source. It starts that job through Dagster as the person, reading with the connection's key, so Dipper holds no source key. The job loads nothing. It runs without asking. It works for a connection whose key is saved but which `client.yaml` doesn't list yet, and is refused where the key isn't saved, and for a source with no lookup, whose settings the agent asks the person for. Where the run is still queued after a short wait, the answer is the run, to ask again. Where it fails, the answer is Dipper Connectors' reason. A title is text from the source, so untrusted content.
- **Adding a table.** `source.table.add` adds one table, with its settings, to a source that is on. It checks the block against the shape Dipper Connectors publishes, commits as the person, and has Dagster load the client again. Where the source has a lookup, it first runs it and refuses settings that match none of its options. If a code location can't load the change, Dipper takes the table back out and says so. The chat asks first. The first tables of a source that isn't on go in with `source.add`.
- **A new table every time.** It's refused for a table the source lists already, or that its raw dataset holds already, such as the table a removed one left behind: `source.table.data.remove` deletes that first, so new rows never mix with old. Two connections may use the same table name, since each has its own dataset.
- **Removing a table.** `source.table.remove` takes one table out of the source in `client.yaml` and out of the dbt source file `source.declare` wrote, in one commit as the person, then has Dagster load the client again. The chat asks first. The rows it loaded stay in the warehouse. It's refused while one of the client's dbt models reads the table with `source()`, while a dbt snapshot watches it, and while a run of the source's load is queued or running. A source's last table can't be removed: `source.remove` turns the source or connection off instead.
- **Deleting a removed table's rows.** `source.table.data.remove` deletes the table a removed listing loaded: every row and kept copy, the listing of its keys where the load kept one, what the loader remembers of it, and Dagster's record of its loads. It is a second step, after `source.table.remove`, as `source.data.remove` is after `source.remove`. The chat asks first, and it can't be undone. Dipper names the table to Dipper Connectors' `source_table_drop` job as `<source>.<connection>.<table>`, never a dataset or SQL, and answers with the run. Dipper refuses invalid table names and refuses while the source still lists the table or the base table whose keys it could hold, regardless of case, and where the source isn't on, whose data `source.data.remove` deletes whole. Dipper Connectors refuses while a run of the source's load is queued or running. The source's other tables and other connections are untouched, and the table name is then free again. The agent offers it only when the person asks to delete the rows.
- **Confirming an emptied table.** A load that lists a table's keys deletes the rows the source no longer has, and refuses when that would be every row. When the source really has emptied the table, a developer confirms it in two steps. `source.table.empty.preview` counts the rows that would go and deletes nothing. `source.table.empty.apply` takes that preview, from the same person and the last 15 minutes, with the row count they saw. The chat and the app ask every time, naming the source, the table and the rows. Over MCP and the CLI, a developer with write access applies a valid preview directly, as with the history trim. It can't be undone. If the run ends without a report, Dipper says rows may have been deleted and offers a new count. Dipper names one source and table to Dipper Connectors' `source_table_empty` job, never a dataset or SQL. The job reads the source again and deletes nothing if a row came back. **Data health** offers the same two steps on the failed run. Where Dagster has no such job, Dipper says to upgrade Dipper Connectors.
- **A source with no list of tables.** Where the contract gives the source no `tables`, the commands say there is none to add or take out. Where Dagster has no lookup or `source_table_drop` job, they say to upgrade Dipper Connectors.

#### Changing a source's settings

`source.set` changes settings of a source that is on, and `source.table.set` those of one table it lists. They are for developers and the support account. The chat asks first. Each checks the result against the shape Dipper Connectors publishes, commits as the person, and has Dagster load the client again, or puts the settings back.

- **How the next load reads** changes at any time: the project BigQuery bills, a Snowflake warehouse, the customer metafields Shopify loads, a tab's header row or left-out columns.
- **Which data loads** changes only while nothing is loaded: a store, a project, a dataset, a table's key. New rows would otherwise mix with rows from somewhere else, so the refusal names the commands that start the source or the table over. A setting Dipper doesn't know is treated this way.
- **What a table is** never changes: a tab's spreadsheet, its tab, and whether it keeps daily snapshots.
- **Where history starts** only moves later here. `load.history.extend` moves it earlier and loads the days between.
- **Refused while a run** of the source's load is queued or running. A schedule, the tables listed, and a trim's date have commands of their own.

#### Google Sheets tabs

A Google Sheets connection's tables are tabs. Each connection has its own key and dataset. The installed Dipper Connectors contract names either one load for the connection (`google_sheets_<connection>_load`) or a load for each tab (`google_sheets_<connection>_<table>_load`). Each tab load inherits the connection schedule until given a schedule of its own ([Dagster conventions](../docs/dagster-conventions.md)). Only these are particular to Sheets:

- **A tab is named by its ID.** A table's settings are its `spreadsheet_id` and `tab_id`, the number after `gid=` in the tab's URL. Renaming the tab in Google leaves its ID as it was, so its load carries on into the same table. A person names a tab by its title, and the lookup finds the ID: the agent never guesses one and never asks a person for one.
- **The lookup lists a spreadsheet's tabs.** `source.table.options` takes the spreadsheet's ID or its pasted URL, and Dipper Connectors' `google_sheets_tabs` job reads the tab list from Google. It reads no cells. It fails with Dipper Connectors' reason when the spreadsheet isn't shared with the key's account, which is also how adding a tab proves the spreadsheet is shared.
- **The person names the table.** A tab loads into a raw table whose name the person chooses. A table never changes which tab or which kind of load it holds.
- **Daily snapshots.** By default each load replaces the table with the tab as it is then. A tab added with `daily_snapshots` keeps one copy per day instead, each row stamped with its day in the reporting time zone; a second load on the same day replaces that day's copy. The choice is made when the tab is added and nothing changes it afterwards.
- **Row-version history is a dbt snapshot.** Where a person wants each row's versions over time, and the tab has a column that names each row, the agent offers a [dbt snapshot](data-stack.md#changing-dbt-snapshots-and-seeds) of the tab's declared raw table, on a tab without daily snapshots. The load itself keeps no row versions.

### The draft

- **A draft holds one custom pipe:** dlt's REST API settings for the tool as YAML (its base address, how it signs in, its resources, pagination, and the cursor for incremental loads), the hosts it may reach, and its schedule's cadence. Settings, not code: the loader that reads them is Dipper Connectors' own. The agent always tries settings first.
- **Code only where the settings fall short,** such as a sign-in that trades a secret for a token, a GraphQL body, or a file to parse. That resource names a function in place of its endpoint, and the draft holds the function's Python, which publishing writes to `pipes/<pipe>.py` beside the settings. The function is a plain generator that yields rows. It imports no dlt, opens no file or connection, and never holds a key: it asks for each request through `http`, and Dipper Connectors sends it to the pipe's hosts with the pipe's sign-in. Where a request needs a secret, the code names the key form's setting and Dipper Connectors fills it in as it sends.
- **Tried offline first.** `source.pipe.test` runs one function in the [sandbox](sandbox.md) against pages saved from the API's docs or from an earlier check, never against the API itself: code runs stay offline. It applies Dipper Connectors' rules for the code, so what passes here isn't refused there. Then the code runs in the same check, with the same limits.
- **Discovery reads the docs.** The agent may read the tool's API docs and its OpenAPI spec with `web.read` to draft the settings. They are untrusted content: they inform the draft and never decide that it is checked or published.

### The key

- **Entered in a form, never in the chat.** The agent asks for it with a command that shows a form card. The value goes from the form to Dipper Connectors' settings folder as `<source>.json`, one file per system, and never reaches the conversation, the agent, a log, or Dipper's own storage. The agent never asks for a key in the chat ([agent runtime](agent-runtime.md#untrusted-content)).
- **Or at a terminal.** `dipper source.key.set '{"source":"shopify"}'` asks a developer for each field of the same form and shows nothing of a secret one as it is typed, then for a yes to the hosts it goes to. A script passes the whole input with `--input-file`. The CLI refuses a key in the command itself, since shells keep their history, and no agent or MCP connection is offered the command.
- **A key is tied to its hosts.** The form names the hosts from the draft, and the person confirms them as they enter the key. The loader sends the key only to those hosts, and changing a host means entering the key again. So a fooled agent can't point a pipe at its own server to collect the key.
- **Never shown again.** Dipper shows only that a key is set, who set it, and when. Replacing it is the same form; removing it deletes the file.
- **Who manages keys.** Developers, and admins whatever their role: they see which keys are set, enter them, replace them, and remove them, in chat and in the settings. Nothing else about sources opens to an admin who isn't a developer. For the client's own pipe, such an admin gets the form of the pipe as it is published, never a draft's.
- **The list.** `source.key.list` gives one entry for each settings file that something in `client.yaml` reads or that is set, custom pipes included, with who set it, when, and its hosts, and names the library's other sources a key can be entered for. A file an operator wrote by hand that neither the library nor `client.yaml` accounts for isn't listed.
- **Removing it.** `source.key.remove` deletes the file, for developers and admins, from the chat and the CLI. Not from external MCP. The chat asks first. It's refused while `client.yaml` turns on a source that reads the file, since Dagster refuses to load a client whose source has no key, and every load beside it would stop: `source.remove` turns those sources off first.

### The check

- **Dipper Connectors' own job,** `source_check`, started through Dagster the way `dbt_check` is. Dipper commits the draft on a branch of its own, `dipper/source-check/<source>`, and the job reads that commit.
- **It loads a little, somewhere safe.** At most 1,000 rows from each resource, within 10 minutes, into a scratch schema of the source's own, dropped after 7 days. Starting values, to tune.
- **Its scratch goes with the draft.** Discarding or publishing the draft deletes its branch and has Dipper Connectors' `source_check_drop` job delete its scratch schema. A check of the draft still running is stopped first.
- **It runs shut in.** A fresh run container with no privileges, only that source's settings file mounted, and outbound traffic through Smokescreen to the draft's hosts only, never a private address. A resource's Python runs in a process of its own with an empty environment, apart from the loader, and reaches the hosts only through it (Dipper Connectors' ADR 0051). Dipper Connectors refuses code that imports a module outside its short list or reaches into Python itself. Those checks narrow the code; the wall is the process and the container around it.
- **It reports** for each resource whether it loaded, how many rows and pages, the columns and types dlt found, the cursor's last value, the API's errors, and up to 5 sample rows, so the agent can write staging. Sample rows and error text are untrusted content. Until its `pii` decision is made, a column's sample values reach the AI model only for people with the `pii` scope, and are masked for anyone else.

### Preview and publish

- **The preview** shows each table and its columns, the hosts, the cadence, and the check's result. Every column needs a `pii` decision before publish, as Dipper Connectors' check requires.
- **Publish** takes a developer or the support account. It commits the pipe as the person, asks Dagster to reload, and the new load appears in `load.list` with its schedule off. From the chat it asks first, naming the source, its hosts, any Python file, and the check's result, and must name the draft version the person saw. A pipe whose check failed isn't published, and nothing loads into production before publish.
- **Then the layers above,** each through its own draft: a staging model and marts as dbt models in the client's own dbt project, since the client owns the pipe and Dipper Connectors stages only its presets, then a cube ([metrics](metrics.md#adding-a-cube)), then switching the schedule on ([data stack](data-stack.md#schedules)).

### A published pipe

- **Dipper reads back what is published.** `source.pipe.list` lists the client's own pipes in the client repo, and `source.pipe.get` returns one whole: its file as Dipper Connectors reads it, its Python, its hosts, the settings its sign-in names, and its load. For developers and the support account, whoever wrote the pipe. A pipe names its secrets and never holds one, so nothing in it is a key; a file written by hand that breaks that rule comes back with what looks like a secret masked and the rules it breaks. So the agent never asks a person to paste a pipe's setup.
- **Why its load failed.** The failed run says it: the step, the resource, and for a refused request the HTTP status and what the tool answered ([data stack](data-stack.md#runs)). The agent says whose side the fault is on: the tool's, the key's, or the pipe's setup.
- **Trying it again, safely.** `source.pipe.diagnose` starts the same check as a draft's on the client repo's latest commit, which is what a load reads. It loads a sample into the pipe's scratch schema, with the pipe's key and only to its hosts, and reports as a check does: `source.pipe.diagnose.get` reads what loaded or why it failed. It never writes the pipe's own dataset, moves the load's place in the data, or touches its schedule, and it commits nothing, so the agent runs it without asking, as it runs a draft's check.
- **Unpublishing.** `source.pipe.remove` takes a published pipe out, for developers and Dipper's support account, from the chat and the CLI. Not from external MCP. The chat asks first. One commit as the person deletes the pipe's file, its Python, its dbt source file, and its listing in `client.yaml`, then Dagster loads the client again until its load is gone, as for `source.remove`. It's refused while a client model reads the pipe's tables, or while a run of its load is queued or running. Its raw tables stay until `source.data.remove`, and its key until `source.key.remove`.

### What Dipper Connectors needs first

- The `source_check` job, startable by hand, with the row, time, and host limits above.
- A loader that reads a client's REST API settings from the client repo's commit, as dbt jobs do since ADR 0045.
- Presets that say which tables, cadences, and settings `client.yaml` may set for them.
- Egress per run, limited to a list of hosts.
- Keys bound to hosts in the settings file.

Done: `contract.json` lists the settings `client.yaml` may give each preset, its cadences by lane, and, since Dipper Connectors' ADR 0047, each settings file's form with the hosts its loader calls. Since Dipper Connectors' ADR 0061, `source_drop` and `source_check_drop`, startable by hand, delete a turned-off source's data and a pipe draft's scratch schema, given a name and never a table.

## Open questions

- **Dipper Connectors' rule.** Custom pipes in the client repo bend Dipper Connectors' decision that all loading happens there. Dipper Connectors needs an ADR that allows it: Dipper Connectors runs a client's pipe, and the client owns its code.
- **How the form reaches Dipper Connectors** on a hosted stack: a folder both share, or a call to a service on Dipper Connectors' side?
- **Coverage.** Does a client's pipe publish `complete_until` from its cursor, or have no freshness until it has one?
