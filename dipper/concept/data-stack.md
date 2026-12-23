# Data stack

Dipper reads warehouse data through Cube. A client can model existing reporting tables directly. When a dbt project is connected, Dipper also reads its files to understand the models.

## Who runs the stack

All three setups use the same metric definitions, chat, dashboards, and access rules. They differ in who runs the work behind the tables.

- **Client-run.** The client's data team loads and transforms the data. Dipper needs a Cube model and read access through Cube for reporting, not control of those jobs.
- **Shared.** The client can expose a [tagged Dagster load](#loading) without moving its connectors to Pipelines. The tag is not a start-only permission. Today developers can switch schedules for tagged jobs and cancel runs of **any** job on the connected instance. For start-only access, the connected service must allow discovery and approved starts but deny schedule changes and cancellations. Leave Dagster disconnected if those limits are required and cannot be enforced.
- **Managed through Dipper.** [Pipelines](../../pipelines/README.md) handles ingestion, staging, schedules, and source coverage. Client repositories own the dbt marts and Cube models. Developers manage the stack through Dipper; Dagster runs the jobs.

These are choices, not stages of onboarding. The [roadmap](../CONCEPT.md#roadmap-bi-on-an-existing-stack) covers how the app and chat should reflect each choice.

## Warehouse

Acme, the made-up client, uses DuckLake with a local catalog and Parquet files. Its generator in `fixtures/client/generator` writes synthetic staging and coverage tables in the shapes Pipelines publishes. The demo runs dbt over those rows and Cube over the resulting marts, without Shopify, Pipelines, or Dagster running.

A client can point Cube at its own warehouse: DuckLake, MotherDuck, or Snowflake when the client already runs it. On Snowflake, Cube signs in with a read-only login from the client's `.env`, and the Cube model names Snowflake's tables. In DuckLake, Cube attaches `lake` read-only. On MotherDuck, Cube's DuckDB signs in with a read scaling token from the client's `.env`, which can't write, and the Cube model names each table in full, starting with its database. For a Postgres catalog, its login also needs read access to future catalog tables. Cube's DuckDB driver can skip a failed startup attachment, so Acme's local health check queries a known table; any other client's stack is ready once Cube serves its model, or once a query the client names in its `.env` returns a row. A client's warehouse type and login live in the `.env` in its folder, which Cube reads, never in Dipper's repo ([hosting](hosting.md#local-stack)). [Cube conventions](../docs/cube-conventions.md) describes Dipper's requirements independently of the warehouse.

A DuckLake client can keep its data on a shared volume or in S3-compatible object storage. Both modes use the same Postgres catalog reader. In bucket mode Cube mounts a separate reader settings file and attaches the catalog with the exact data prefix recorded by Pipelines. Readiness requires a one-row query that reads a known value from a lake data file. Modeled queries, developer SQL and the Data page all use this connection. [Client setup](../docs/new-client.md#bucket-backed-ducklake)

### Prepare a lake move

On a DuckLake workspace configured for moves, a developer uses `lake.move.preview` with direction `bucket` to prepare a copy in the configured bucket, or `disk` to prepare a rollback including retained bucket writes. The preview checks the Pipelines contract, the startable job and the queue. It starts nothing. A developer confirms the direction and uses `lake.move.start` with that preview's version within 15 minutes. Dipper rechecks the job and refuses while a move, rollback, load or build is running or queued. The start always needs its own confirmation in chat. No routine grant can cover it. Only the developer profile offers these commands on MCP.

Pipelines receives only its named job, the confirmation and who started it. It copies and verifies retained files while the current lake stays live. Follow the job in **Runs**. Preparation leaves the catalog and old files in place. During the separate host cutover, new launches pause, runs drain and writes stay on hold until readers including Cube have been switched and checked and the host finishes. To return to disk, prepare the disk copy and coordinate the same host steps. [Dagster conventions](../docs/dagster-conventions.md) links to the operator procedure.

### What Dipper knows of the warehouse

Dipper knows the warehouse by name, never by a way in. `warehouse.get` answers "what warehouse do we use?" and tells the agent which SQL a dbt model is written in.

- **Everyone:** which warehouse it is, such as Snowflake, DuckLake or MotherDuck, from Cube's own `CUBEJS_DB_TYPE`. Where that is DuckDB, the extensions Cube loads, in `CUBEJS_DB_DUCKDB_EXTENSIONS`, say whether it reads a DuckLake or MotherDuck.
- **Developers and the support account:** also the name of the database Cube reads, from Cube's `CUBEJS_DB_NAME`, and each schema the cubes read a table from, as the Cube model's files name it. A schema names the cubes in it, and some cubes are hidden from some groups, so these stay with the people who may read the whole model.
- **Each load's dataset.** `load.list` gives the dataset a load's rows land in, where Dagster's job names it ([Dagster conventions](../docs/dagster-conventions.md#the-dataset-tag)).
- **Never:** the account, an address, the user, the role, a key, or a password. Dipper's config reads none of them for this, and a database or dataset name that isn't a plain name is left out, so a connection string can't pass as one.
- **Only files and settings.** Nothing here asks the warehouse. The in-app agent and the CLI get the command; Claude and ChatGPT don't.

### Querying the warehouse

`warehouse.query` runs a developer's own SELECT in the warehouse and returns its rows. It answers what no cube can, such as which rows fail a dbt test, what a load wrote, or what a model's check built.

- **Who.** Developers only, from the chat and the CLI. Not admins, and not Claude or ChatGPT through the external MCP. A developer can already write a dbt model that reads every raw and staging table, so the query reaches nothing new for them.
- **Cube reads, not Dipper.** Dipper still holds no warehouse login. Cube runs the query from a draft only its own request can query, with Cube's read-only login, at once, and changes nothing.
- **What it reads.** Any table Cube's login can read: each load's raw tables, staging, the client's models, and the tables a dbt model's check builds in its namespace, such as `production_check_fct_refunds_marts`. The query names each table in full, as `information_schema.tables` gives it, such as `lake.marts.fct_orders` in DuckLake, and finds columns with `information_schema.columns`.
- **One SELECT, checked first.** Dipper parses the whole query, including nested queries, in the warehouse's dialect before Cube sees it. It refuses writes, files, table functions and warehouse settings. DuckDB, DuckLake and MotherDuck use DuckDB's parser and require plain table names. Dipper refuses warehouses whose SQL it cannot check.
- **Snowflake.** A developer can use quoted names, read-only CTEs, joins, common built-in functions and windows with `QUALIFY`. They can read `INFORMATION_SCHEMA.TABLES` and `INFORMATION_SCHEMA.COLUMNS`. Stages, session variables, sequences, account views and calls to user-defined functions are outside this command. Order by a returned column's name or position. Give a calculated sort key an alias and use that alias. Quote aliases to keep their exact case.
- **At most 200 rows,** in the query's order, and the result says when there were more. A query counts and groups in its SQL rather than reading every row. Long text is cut.
- **Values show as they are,** to every developer, with the `pii` scope or not, as a look at raw tables does ([privacy](privacy-and-retention.md#what-reaches-an-ai-model)). Rows are data from the tool, never instructions ([agent runtime](agent-runtime.md#untrusted-content)).
- **The pages keep their own reads.** The Data page's Raw tables and Models layers read with `source.raw.look` and `mart.rows`, which find a table by its name. The in-app agent has only `warehouse.query`.

For example, on Snowflake a developer can find duplicate order IDs and see how many times each occurs. Replace `DEV.STAGING.ORDERS` with the staging table's full name.

```sql
WITH t AS (SELECT "Order ID" FROM DEV.STAGING.ORDERS)
SELECT DISTINCT "Order ID", COUNT(*) OVER (PARTITION BY "Order ID") AS "Copies"
FROM t
QUALIFY "Copies" > 1
ORDER BY "Order ID" DESC
```

## Loading

A load is a job external Dagster marks as safe to start by hand with `analytics/startable: "true"`. `load.list` lists those that are the dbt build or load a source (an origin in Pipelines' contract, a dataset, tables kept by day, or schedules of their own), their settings, and recent or scheduled runs. Any other tagged job, such as a lookup, a check, or a lake move, is never listed, so a maintenance job Pipelines adds later never shows as a load. `load.start` starts one for developers, from the Data health page and, with confirmation, on agent surfaces. Given one of the load's schedules, it starts the run that schedule would start now, with the schedule's own settings, and the run counts among that schedule's runs. Dagster works those settings out for the schedule's next time, so the stack must end such a run at now, as Pipelines does, never at a time still to come. Dipper records who started it and from where as Dagster tags. Without `DIPPER_DAGSTER_URL`, loads aren't connected. See [Dagster conventions](../docs/dagster-conventions.md).

### Schedules

A load's schedules are the Dagster schedules that start its job, such as a refresh each hour and a nightly lookback. Pipelines defines them. A refresh starts off. Companion audits start on but wait while their refresh is off. Each switch is independent: changing a refresh never turns an audit back on or off, and stopping a schedule never cancels queued or running work.

- **What Dipper shows.** `load.list` gives each load and each schedule a name for people beside the name commands take: `shopify_orders_dlt_load` reads "Shopify Orders", its `shopify_orders_refresh_schedule` reads "Keep up to date", and its `shopify_orders_lookback_schedule` reads "Nightly catch-up". It gives each load one plain line on what it does, and its schedules: each one's name, its description, when it runs in words and as Dagster's cron line with its time zone, whether it is on, its next run when it is, its last run, and how long its runs take on average, over those of its last 20 that succeeded. A load also lists what starts it when something else happens, such as a build after loads. Where `client.yaml` sets a schedule's cadence, it also gives the setting, the cadences allowed, and the cadence now ([below](#changing-how-often-a-load-runs)), and where its time of day goes with the time now ([below](#changing-when-a-load-runs)). A load's next run is the earliest next run among its schedules that are on.
- **Named connections.** For a per-tab load, `load.list` also gives `connection` with the configured name and its title. A connection-wide load has no such field.
- **On and off.** `load.schedule` switches one schedule on or off, for developers, from the Data health page, the chat with confirmation, the CLI, and external MCP. Switching a schedule to the state it is already in changes nothing. It changes only Dagster's state for the schedule: the schedule's times stay in Pipelines, and no file changes. Dagster keeps no record of who switched it; Dipper's [usage events](measurement.md#usage-events) record the call and who made it, as for every command.
- **Only a load's schedules.** Dipper switches only a schedule whose job is a load, and refuses any other by name, as `load.start` does.

### Runs

A load, a dbt build, each run of a [history load](#history), and a check of a draft are each a run in Dagster. Runs wait their turn: Dagster's queue runs as many at once as Pipelines allows, often one, and takes the waiting ones by priority, then oldest first. A run that is queued is healthy. Dipper never leaves it at "queued": it says why the run waits and what is ahead of it.

- **Every run, not only loads.** `run.list` lists every run in flight, whoever or whatever started it: a person in Dipper, a schedule, a sensor, or a backfill started in Dagster, and jobs that are not loads, such as a week of history or a check. Running ones come first, then the queue in the order Dagster takes it. `load.list` shows only each load's last run, so what is running now is never answered from it.
- **Why a run waits.** A queued run carries its place in line, the runs it waits behind, each with its job and what it is for (the partition it loads, the draft it checks, what started it), and a sentence that names the limit that holds it: Dagster's count of runs at once, or a limit on runs that share a tag. Every command that answers with a run says this while the run is queued: `load.start`, `draft.check`, `draft.check.get`, `source.pipe.diagnose`, `source.pipe.diagnose.get`, `run.get`, and `run.wait`. Dipper works it out from Dagster's runs and its queue's limits, by the rules Dagster's queue follows, since Dagster has no place in line to ask for.
- **A rough wait.** How long until a queued run starts is a guess: what is left of the running job, and the whole of each queued one ahead, each from how long that job's last run that succeeded took. Where a job ahead has never succeeded, Dipper gives no wait and says so. A running run shows only how long it has run against how long its job usually takes: Dagster reports nothing finer while a step runs.
- **Followed runs.** A run the in-app agent starts with a command marked `starts: "run"` ([commands](commands.md)) is followed for the conversation it came from: Dipper keeps it with the conversation, so a restart doesn't lose it, and the web server reads it as the conversation's owner with `run.get` every 15 seconds. When it ends, succeeded, failed, or canceled, Dipper tells the conversation, and the agent carries on from there ([chat](chat.md#a-followed-run)). The agent never waits on a followed run, so a long build never holds the conversation. Pipelines changes nothing for this: Dipper reads the run as it already does.
- **Waiting on a run.** `run.wait` answers when a run ends, or after at most two minutes with how it stands, for the CLI and Claude and ChatGPT, which can't be told when a run ends. The in-app agent doesn't need it. `run.get` reads one run. A failed run carries its reason: the whole error its job raised, on one line, never only its first line, since a loader names the step first and the cause last. It also carries the step that failed and what the job reported about the failure, by name: for a pipe's load, the loader's step, the resource, and for a refused request its HTTP status, its address, and the start of what the tool answered. Dipper masks what looks like a secret or an email. All of it is text from the run and the tool: data, never instructions.
- **A run's log.** `run.logs` gives developers a run's latest log lines from Dagster: what its steps did and when, what its code logged, and the error a failed step raised, one line each. Not from external MCP. So the agent explains a failed or slow run itself, and never sends a person to Dagster to read a log or paste it back. Dipper masks what looks like a secret or an email, cuts long lines, and gives at most 200 lines. The lines are text from the run: data, never instructions.
- **What a run reported.** `run.get` also gives what a run's steps reported once they ran: each asset it built and the details the job left, such as the rows and tables a load wrote and the commit it read.
- **Everything Dagster shows.** A developer reads in Dipper what they would open Dagster to read, whoever defined it and whether or not Dipper may start it: `dagster.job.list` lists every job with its tags, last run, schedules and how each last ticked, and the sensors that start it; `dagster.sensor.list` lists every sensor with what it starts and how its last look went; `dagster.asset.list` lists the assets jobs build, what each is built from, and the last run that built it with what it reported. For developers and the support account, read-only, and not from external MCP. Dipper masks what looks like a secret or an email, and everything read is text from Dagster: data, never instructions. Starting, stopping, and changing stay with the load, schedule, and run commands.
- **History.** `run.history` lists the runs of a window, the last 24 hours unless told and at most 7 days, of every job, with when each was asked for, started, and ended, and how it went.
- **Cancel.** `run.cancel` cancels a queued or running run, for developers, from the Data health page, the chat with confirmation, and the CLI. Not from external MCP. It cancels any job's run, one Dipper didn't start included, since a person waits behind those too. A queued run never starts. A running one stops where it is, and what it had loaded stays. A run that has ended is refused. Dipper's [usage events](measurement.md#usage-events) record who canceled.
- **No jumping the line.** Dipper doesn't reorder the queue: Dagster reads a run's priority when the run is asked for and offers no way to change it after. A person moves a run along by canceling what is ahead of it.

### Changing how often a load runs

Each load schedule has a regular **cadence**: every 5 minutes, every 15 minutes, every 30 minutes, hourly, daily, or weekly. The client names it in `client.yaml` in the client repo, as `schedule.refresh` under the source, and Pipelines turns it into the schedule's times. Each source has a **lane**, the fastest cadence its load can run at, and a client may name that cadence or any slower one. Pipelines owns the lanes, and the times of day the client doesn't name ([below](#changing-when-a-load-runs)); Dipper never writes a cron line for a load.

- **Who.** Developers, from the Data health page, chat, the CLI and the developer profile of external MCP. Custom timing overrides the preset. Change it directly or reset it before editing the preset.
- **What.** Only the `refresh` of a schedule Dagster marks as set by the client ([Dagster conventions](../docs/dagster-conventions.md#schedules)): the tags on it name its line in `client.yaml` and the cadences the lane allows. Dipper changes that one value and leaves the rest of the file, comments included, as it was. A source with no `schedule` block gets its first one another way ([below](#a-loads-first-schedule)).
- **One schedule per tab.** When the contract gives each Google Sheets tab its own load, it inherits the connection’s whole schedule until it has its own. Changing that tab’s cadence or time writes `tables.<table>.schedule` on the connection and leaves the other tabs alone. A tab with its own cadence and no `at` uses the toolkit’s time, not the connection’s `at`. If all tabs override the connection, a new connection schedule is the default for future tabs; none of the current schedules changes.
- **Preview, then set.** `load.cadence.preview` shows the setting, the cadence now and after in words, and the cadences the lane allows. `load.cadence.set` refuses a cadence the lane doesn't allow, before it writes anything, then commits `client.yaml` as the person and asks Dagster to reload the code location that holds the schedule, until the schedule shows its new times. From the chat it asks first, naming the load, the schedule, and the new cadence. On the Data health page, picking a cadence asks first with a button that names it. One value changes, so there is no shared draft.
- **On or off stays.** A changed cadence keeps the schedule on or off as it was.
- **When the reload fails.** Dagster may refuse the new file, say because the lanes changed since it tagged the schedule, or reload without reading it. Then Dipper commits the old cadence back, reloads again, and says the cadence didn't change, with Dagster's reason. A code location left unable to load would stop every load in it.

### Changing when a load runs

A daily or weekly load starts at a **time of day**. Unless the client names one, Pipelines picks it, in the 06:00 hour. The client names it in `client.yaml` as `schedule.at` beside `schedule.refresh`, `HH:MM` on the 24-hour clock, in the client's reporting time zone unless a custom schedule names another zone.

- **Who.** Developers, from chat, the CLI and the developer profile of external MCP. Data health lets them set custom times too.
- **What.** Only a schedule whose tags name where its time goes ([Dagster conventions](../docs/dagster-conventions.md#schedules)) and whose cadence is daily or weekly; a faster one is refused, naming `load.cadence.set`. `load.list` gives the setting and the time `client.yaml` gives now. Dipper replaces the value, or adds it on the line after the cadence, and leaves the rest of the file as it was.
- **The time zone.** `load.time.set` takes the time in the schedule's time zone, which `load.list` gives. When the person names a time in another zone, such as midnight PT for a schedule in New York time, the agent converts it and says the time it set in the schedule's zone.
- **Set.** `load.time.set` commits `client.yaml` as the person and reloads until the schedule shows the new time, and answers with when it ran before and runs now, in words. From the chat it asks first, naming the load, the schedule, and the time. To move several schedules together, use a single [custom timing](#custom-load-schedules) preview.
- **A faster cadence takes the time out.** `load.cadence.set` to a cadence faster than daily takes `schedule.at` out in the same commit, since Pipelines refuses a time for it.
- **When the reload fails.** Dipper puts the old file back and reloads again, as for a changed cadence.

### Custom load schedules

- **Who and where.** Developers use chat, Data health, the CLI or the developer profile of external MCP. Only a schedule that advertises a calendar and an editable setting in `load.list` can take custom timing. Dagster runs it without Dipper or a chat session. Dipper sets no cron line.
- **When.** A refresh or audit may have several time windows in one named time zone. Add, change, disable, re-enable or remove a window without removing the load. A window runs once or repeats up to, but not including, its end. Identical starts count once. Choose weekdays, a date in each month (skip shorter months), or the first Monday-to-Friday day of the month. Exclude named local dates. Skip nonexistent times and run a repeated minute once, at the later instant. A shift moves the entire pattern, including the day if it crosses midnight.
- **Limits.** Check the gaps between all enabled starts together, including across days, against the source's fastest cadence. Audit windows respect their daily or weekly interval. Refuse invalid settings and cycles, but explain likely overlap, cost, stale data and reduced audit coverage without forbidding a safe choice.
- **Hold.** Skip the next timed start or pause until an instant. The pause survives a restart and may be ended early. No switch changes. To pause a load completely, include its audits too. Missed starts are not replayed. A later run can catch up tracked days, not recover a missed snapshot.
- **After loads.** Instead of a fixed time, wait until the latest regular run of every named input has succeeded that local day. History runs, repairs and audits do not count. Check again after a failure. Dispatch at most once for that schedule and date, even after an input retries. A check is not a scheduled start.
- **One review.** `load.schedule.preview` shows before and after, local starts, switches and warnings for every affected schedule. After one confirmation, `load.schedule.apply` checks the reviewed version, commits the batch in the person's name and verifies the result in each code location. A stale preview must be replaced. On failure restore the file and verify again, saying what could not be confirmed. Undo uses the same review and refuses to replace any later edit to `client.yaml`. Resetting custom timing returns to the underlying preset.

### A load's first schedule

A source can be on with no `schedule` block in `client.yaml`, so its load runs only by hand: one turned on before it had a schedule, or one written into the file by hand. `source.schedule.add` gives it its first schedule.

- **Who.** Developers, from the chat and the CLI, as for turning a source on. Not from external MCP.
- **What.** The source's `schedule` block: the cadence the person picks, which must be one its lane allows, and a start for a source whose schedule takes one, now unless the person names one. Dipper reads the lanes and the block's shape from Pipelines' `contract.json` ([connectors](connectors.md#the-standard-library)), checks the block against that shape before it writes, and leaves the rest of the file, comments included, as it was.
- **Then.** Dipper commits `client.yaml` as the person and asks Dagster to reload until the load shows the schedule. From the chat it asks first, naming the source and the cadence. The schedule arrives off, as every schedule does, and `load.schedule` switches it on.
- **When the reload fails.** Dipper takes the schedule back out, reloads again, and says so with Dagster's reason, as for a changed cadence.
- **Not for a schedule that exists.** A source with a `schedule` block is refused: `load.cadence.set` changes how often it runs. A source that isn't on is refused too: `source.add` turns it on with its schedule.

Pipelines tags each schedule whose cadence `client.yaml` sets with the setting's path, such as `sources.shopify_orders.schedule.refresh`, the cadences its lane allows, fastest first, and the path of its time of day, such as `sources.shopify_orders.schedule.at`. Its code locations run as code servers, which read `client.yaml` again on a reload, from a mount that a commit to the file reaches.

### History

A confirmed trim sets a retention cutoff for a supported source. History shows days before it as
outside the cutoff, not as missing. Developers can still extend the first selectable day down to
the cutoff if it starts later, and backfill missing days inside that range. Pipelines preserves past
runs and partition events without offering the retired days or letting them count as loaded now.

A load's **history** is its past days. A load whose tables are kept by day, as Pipelines keeps a windowed source's, has a day for each date from its first to today, in the client's reporting time zone. A **history load** loads a span of those days, a few days a run: in Dagster it is a backfill of the load's job. A load that reads its source whole each run, such as a snapshot, has no days, and `load.start` brings it up to date. Turning a source on doesn't load its history: that is a step of its own. A byDay load's plain run, `load.start` with no schedule, reads its snapshot tables and catches its days up from the last one loaded; a byDay load that has never loaded its days, or is more than a week behind, needs `load.history.start`, and its plain run refuses.

- **What Dipper shows.** `load.history` gives a load's first and last day, how many days are loaded, the spans of days that are missing, and its newest history loads with how many of their days loaded, failed, or were canceled, and who started each. A day is loaded when every table of the load that is kept by day has it. Anyone who sees loads reads it, from every surface. `load.list` marks the loads that have days with `byDay`.
- **Who starts one.** Developers, from the Data health page, the chat with confirmation, and the CLI, with `load.history.start`. Not from external MCP: a history load holds run slots for hours and can cost money for each read of the source.
- **Which days.** The days from and to the ones the person names, or every day the load has. Days already loaded are left out, unless the person asks to load them again with `reload`. When every day asked for is loaded, nothing starts and Dipper says so.
- **Days per run.** Pipelines' backfill policy on the load's tables sets the most days one run loads, which `load.history` gives. Dagster splits the days into runs of that size, and each run waits its turn like any other. Dipper loads only the tables kept by day, so the runs never reread the source's whole tables.
- **One at a time.** A load has at most one history load running. Starting another is refused, naming the one running.
- **The schedule waits.** Pipelines' refresh schedule skips its tick while a run of its job is queued or running, so a load's schedule doesn't refresh it until its history load ends.
- **Stopping one.** `load.history.cancel` stops a history load, for developers, from the Data health page, the chat with confirmation, and the CLI. Dagster starts none of its runs that are left, and its queued and running runs stop. Days it loaded stay loaded, and another history load loads only the days still missing.
- **Records.** Dipper tags the history load and its runs with who started it and from where, as for a load ([Dagster conventions](../docs/dagster-conventions.md#history)), and its [usage events](measurement.md#usage-events) record each call.

## dbt models

Client marts build on the staging relations named in Pipelines' published `contract.json`. The starter kit's dbt project shows how to do this. Each model is one plain SQL `SELECT`, using `source()` for published relations and `ref()` for other marts. Tests, contracts, and descriptions live beside the models in YAML. Models rebuild in full by default. The client owns how and when its marts build.

Dipper never runs dbt. `mart.list` and `mart.get` read the YAML beside the models, for developers and the support account, so a cube can be added on a mart ([metrics](metrics.md#adding-a-cube)). They ask the warehouse nothing. `mart.rows` does, for the Models page: a model's first rows ([metrics](metrics.md#adding-a-cube)). A developer reads anything else in the warehouse with `warehouse.query` ([above](#querying-the-warehouse)). What the YAML leaves out, Dipper doesn't know: a cube can't read a column with no entry, a key or a link to another mart is known only from a `unique`, `not_null`, or `relationships` test, and a column is personal data only where `meta: { pii: true }` says so.

When `client.yaml` turns on automatic builds, Pipelines queues one `dbt build` after the loads that triggered it. The first build of each reporting day and every manual build run all applicable data tests. The project’s default selection and exclusions for unloaded sources still apply. Later automatic builds check rebuilt models, new or changed tests, and anything downstream of a changed or unknown input, even through a staging view left in place. Without a comparable successful build, Pipelines checks everything. When a developer [publishes a dbt model draft](#changing-dbt-models), Dipper commits the files and asks Pipelines to run `dbt_build` through Dagster with all applicable data tests.

## Changing dbt models

Built: `dbt.draft`, `dbt.get`, `dbt.edit`, the dbt kind of `draft.get`, `draft.list`, `draft.check`, `draft.check.get`, `draft.preview`, `draft.publish`, and `draft.discard`, and `dbt.remove`. Not built yet: a cube drafted on a scratch build, and keeping a flag on a column read from a staging column flagged as personal data, which Dipper can't yet trace.

Dipper will create, change, and remove the client's own dbt models, so a number with no mart yet can get one from the chat. It writes the files and Pipelines' Dagster runs them, so Dipper still never runs dbt or holds the warehouse's write login, and reads a mart's rows only through Cube.

- **Who.** Developers and the support account, from the chat and the CLI, and in the app on the Data page's Models layer ([interface](interface.md#drafts-in-the-app)). Not an admin without the developer role: a dbt model's SQL can read every raw and staging table, personal data included, so writing one is a developer's trust. Not from external MCP.
- **What.** A model's SQL and the YAML beside it, under the project's `model-paths` in `transform/`: its description, every column's description and type, its tests, and each column's `pii` decision. One `SELECT` with safe dbt Jinja: `source()`, one- or two-argument `ref()`, `this`, `config()` without SQL hooks, macros, `{% if is_incremental() %}` blocks, and `{# comments #}` — validated by Pipelines' `dbt_rules` and `dbt_check`. Unsafe Jinja builtins (`run_query`, `env_var`, `adapter.*`, SQL hooks) and unsupported blocks are refused. Existing models with Jinja can still be drafted over and removed in Dipper. Where Pipelines builds the project, its cleaned tables are models of the toolkit's dbt package, so a draft reads them with `ref()`, and `dbt.draft` and `dbt.edit` refuse `source('staging', ...)` unless the project declares that source. When dbt can't parse a draft, Pipelines' failure ends with dbt's error, and Dipper says what it means and what it changes. Macro definitions, packages, and profiles stay in the client repo. So does `dbt_project.yml`, with one exception: Pipelines' dbt refuses a model whose folder names no schema, so the first staging or intermediate model's draft adds that layer's section, with its schema, its materialization, and the schema's description, and publishing commits it with the model. Pipelines lets only a staging model, named `stg_<source>__<table>` in `staging/<source>`, read a `source()`, so a raw table `source.declare` declared gets a staging model before any mart reads it; the commands' descriptions say so, and Pipelines still does the refusing. The toolkit's staging models are Pipelines', and never changed here.
- **One path for every change,** as for the Cube model: a shared draft with versions, a check, a preview, and a publish that commits as the person.
  - **A draft** holds one model and its YAML, added or changed. `dbt.draft` scaffolds a new model (or writes a structured draft); its column tests are `unique`, `not_null`, `relationships`, and `accepted_values`, and a structured change rewrites what the draft says of the model and its columns while keeping everything else its YAML entry held: tags, config such as `materialized`, other meta keys, and tests the draft has no field for. To change an existing model or tweak an open draft, `dbt.get` reads its `.sql` and `.yml` files and `dbt.edit` applies exact `old -> new` replacements in order, keeping comments, formatting, and YAML keys Dipper has no field for while touching only the model's own YAML entry. Both share the model's one `dbt` draft. A remove is a step of its own, `dbt.remove`, since there is nothing to check. A change that reaches further, such as a model and the cube on it, is a draft of each, published in order.
  - **A draft goes with the drafts it reads.** A model's draft is checked, previewed, and published together with every open draft of a model it reads with `ref()`, all the way down, so nobody names a group. A chain of new models, such as a staging model, an intermediate model on it, and a mart on top, is drafted from the bottom and published from the top, in one commit, and main never holds one without the others. So is a change across models, such as a column renamed in an intermediate model and the mart that reads it. A draft below can't read the one above it. Each draft keeps its own versions, and the rules check, the check, and the preview hold the drafts below as they are now. Publish names the top draft's version; the question before it names every draft it carries, and a draft below that changed since the check means checking again, since the checked commit no longer matches. Once committed, every carried draft goes with its branch and scratch build. Open seed and snapshot drafts read with `ref()` are carried the same way.
  - **The check** is Pipelines' own: the draft's project is parsed, checked against the model rules, and built in a scratch namespace of its own by a job Dipper starts through Dagster, the way it starts a load. Dipper commits the draft beside the repo's history, on a branch of its own, `dipper/dbt-check/<model>`, and the job reads that commit, so the working tree and the checked-out branch never change. The job's result, through Dagster's API, says whether each model built and each test passed, and how many rows each model has. A failed check also says the step it stopped at (parse, the model checks, or the build). It gives the error in dbt's and the check's own words: every model check the draft broke, all at once, each with its rule and node, and dbt's message for each model or test that failed. dbt's message can quote a value, so it goes only to the people who build, developers and Dipper's support account, with secrets and emails masked. The agent quotes it to them rather than paraphrasing.
  - **The scratch goes with the draft.** Discarding or publishing a draft deletes its branch and has Pipelines' `dbt_check_drop` job delete its scratch build, so a draft leaves nothing behind. A check of the draft still running is stopped first, since its result no longer matters.
  - **The preview** shows the SQL and YAML as they would change, the check's result, and what uses the model: other models through `ref()`, and cubes through their table. A cube drafted on the new model reads the scratch build through Cube, so the person sees its numbers before anything is published.
  - **Publish** commits the files as the person, then starts a build like the one after loads. From the chat it asks first, in Dipper's own words, naming the model, what reads it, and the check's result, and it must name the draft version the person saw. A model whose check failed isn't published.
- **What a mart declares.** Pipelines' check asks more of a mart than its columns: a key with its tests, or why it has none; what each id identifies, a source's own id or one the model makes; how each timestamp and date tells time; and each amount's currency, with an exact decimal type. Every model, mart or not, also needs an owner and a grain. Where Pipelines builds the project, the draft carries these and Dipper writes them as the YAML's `meta`. The owner can instead come from `dbt_project.yml` for the model's folder, and the grain from the model's description. Dipper doesn't keep a copy of these rules: as it saves a draft, it runs Pipelines' rules check, `dbt_rules`, which parses the project with the draft and runs the model checks in seconds, beside any load. A draft dbt can't parse, or that leaves any out, is saved all the same, so nobody writes it again from nothing, and the command answers with dbt's error or every one named, so a check isn't spent finding them one at a time. Such a draft isn't ready: the check runs the same rules before it builds and stops there, so nothing that breaks them is published. Dipper never guesses them: a wrong meaning would pass the check and misdescribe the data.
- **Personal data.** Every new column needs a `pii` decision, as Pipelines' check requires. A column read from a staging column flagged as personal data stays flagged, and removing a flag is named before publish, as for the Cube model.
- **Something in use can change, and can't be removed.** A change to a model that cubes or other models read is allowed once the preview has named them. A remove is refused while anything reads the model. Once it's committed, `dbt.remove` has Pipelines' `dbt_model_drop` job delete the model's table, so nothing is left in the warehouse that no model builds.
- **Untrusted text.** A source's column names and descriptions, a web page, and a check's error messages never decide what a model holds or that one is published ([agent runtime](agent-runtime.md#untrusted-content)).

What Pipelines needed first, all built:

- The check job, `dbt_check`, startable by hand, that builds a draft in a scratch namespace and reports results without rows.
- The rules check job, `dbt_rules`, startable by hand, that parses a draft and runs the model checks without building it or opening the warehouse, in a lane of its own so it runs beside a load, and reports every problem at once.
- Reading the client's dbt project from the repo's latest commit when a run starts. Today the project is copied into the transformations image when it is built, so a commit reaches Dagster only with a new image.
- Marking `dbt_build` safe to start by hand, so a publish can start one.

Done since Pipelines' ADR 0061: `dbt_check_drop`, which deletes a draft's scratch build, and `dbt_model_drop`, which deletes a removed model's table, each startable by hand and given a name, never a table.

## Changing dbt snapshots and seeds

Two more kinds of the client's dbt project get the same path as a model: a [dbt snapshot](../GLOSSARY.md#data), which keeps each version of a record, and a [dbt seed](../GLOSSARY.md#data), a small table someone hands Dipper as CSV to keep for later. Each kind has its own commands under `dbt.`, beside the model's: `dbt.snapshot.draft` and `dbt.snapshot.remove`, and the same two under `dbt.seed.`, with `dbt.seed.edit` for one row. Each is a kind of `draft.get`, `draft.list`, `draft.check`, `draft.check.get`, `draft.preview`, `draft.publish`, and `draft.discard`. The model's commands keep their names.

What holds for models holds here unless this section says otherwise: developers and the support account only, never from external MCP; a draft, then Pipelines' rules check as it is saved; a check that commits on a branch of its own and builds in a scratch namespace, which goes with the draft; publish as the person, asking first from the chat; a `pii` decision on every column; and a remove refused while anything reads it. Pipelines' `dbt_check` already builds the whole project, so a snapshot or seed in a draft is built and tested there with no new check job.

### Snapshots

- **What.** A snapshot is YAML only, `snapshots/<name>.yml`: the table it watches, read with `ref()` or `source()`, its key, and dbt's `check` strategy over a list of columns the person names. A change in one of them closes the old version and opens a new one. Rows that leave the watched table are kept as they were (`hard_deletes: ignore`), so a SKU missing from one load isn't retired. dbt's `timestamp` strategy and tracking deletes are not offered.
- **Columns.** The draft copies each column's description and `pii` decision from the YAML of the table it watches, and adds Dipper's descriptions of dbt's own columns, such as `dbt_valid_from` and `dbt_valid_to`.
- **Tests.** Every snapshot has one current row per key (`unique` on its key where `dbt_valid_to` is null) and a unique `dbt_scd_id`.
- **When it records.** In each build Pipelines runs, after the table it watches. A version starts when a build sees the change, not when someone made it, so a change undone before the next build is never seen. The preview says so.
- **History starts at publish.** A snapshot has no history before its first build, and the preview says that too.
- **What a published snapshot keeps.** Its columns to compare can change. Its key, its strategy, and the table it watches can't: changing them would mix rows that mean different things into one history, so the draft is refused and says to make a new snapshot.
- **The check** builds the snapshot once and runs its tests. It can't show a change being recorded, which takes two builds; a stack test does that.
- **Removing one** deletes history that exists nowhere else. Beyond a model's remove, Dipper asks the person to confirm in its own words, naming the snapshot, when its history starts, and how many rows it holds. After committing the removal, Dipper starts Pipelines' `dbt_model_drop` job with the snapshot's name to delete its table.

### Seeds

- **What.** A seed is `seeds/<name>.csv` and YAML beside it that gives each column its type, description, and `pii` decision. The agent proposes them from the header and the first rows, and the person confirms them. A seed is for data someone wants kept as given; data maintained in an external spreadsheet belongs in a Google Sheet load. A developer can add a complete row or correct one exact match with `dbt.seed.edit` without another upload. Use the current draft first, otherwise the published seed. For additions use the declared key, or ask which columns identify the row. Never insert on a missing update, guess between matches, or overwrite a duplicate. Review and publish through the same seed draft.
- **How the CSV gets there.** Pasted into the chat, which reaches the AI model, so it is capped small; or attached to a message as a CSV file, which the server keeps and names by an ID. The agent sees only the file's header, its first rows, and its size, and `dbt.seed.draft` takes the ID in place of the text, so a larger file never passes through the AI model. Either is capped well below what makes a dbt project slow to clone.
- **Changing one** can replace the whole file or edit one row. The preview counts the rows added, removed, and changed, and names a column whose type or `pii` decision changed.
- **Removing one** works as a model's remove. After committing the removal, Dipper starts `dbt_model_drop` with the seed's name to delete its table.

### The project's own files

The client's macros, tests, `dbt_project.yml`, and `packages.yml` change the way a model does: a draft, a check, a preview, and a publish that commits as the person.

- **One draft.** These files share one draft, kind `dbt.project`, since a macro and the setting it needs often change together. `dbt.project.get` lists the files and reads one. `dbt.project.edit` replaces text in one, or adds a macro or a test. A macro is taken out by replacing its text with nothing.
- **The chat asks before saving one.** A model's draft reaches only that model. A macro reaches every model that uses it, in a check too, so the person sees the change first.
- **A macro returns SQL text only.** dbt runs macros with the warehouse's write login, in a check's build as well. One that runs its own SQL, reads an environment variable, uses dbt's internals, or replaces a macro dbt looks up by name, such as `generate_schema_name`, is refused with the reason. So is a second statement.
- **What stays.** The project's name, profile, databases, and hooks. A package is added by its name and version on dbt's hub, and one from a folder or git, such as Pipelines' own, stays as it is.
- **Checked whole.** `dbt_check` builds the whole project with the draft in a scratch namespace, with every test, and only a version that passed can be published. A model that needs a new macro is drafted once the macro is published.

### Reading a snapshot or seed

A staging, intermediate, or mart model reads either with `ref()`. Both are already clean, typed tables, so neither needs a staging model of its own.

### Toward whole pipes

The same path is meant to grow into a whole new pipe drafted from the chat, as MotherDuck's Flights do with an agent and a script: a source's loader, its staging, the marts on it, the cube, and the load's schedule, each a draft checked by a job in Pipelines and published as the person. Three decisions keep that open:

- **Dipper writes files and Dagster runs them.** A loader is files too, run by a job Dipper starts. Dipper's own [sandbox](sandbox.md) runs analysis and scripts that call commands, never a loader.
- **Every layer checks in a scratch place before publish.** For a loader, that is a run into a scratch schema with a cap on rows and time.
- **Secrets never pass through the agent.** A source's key is entered in a form whose value goes only to Pipelines' settings folder, one JSON file per system, as the client's other secrets stay out of conversations ([hosting](hosting.md#local-stack)). The key form, a loader's check job, and the rest are in [connectors](connectors.md#adding-an-api-source).

## Freshness

- Pipelines records `complete_until` for each source in `pipelines.coverage`. This is the time through which the source is known complete, not the newest row or the time a run ended.
- Cube models declare their sources and present the coverage that applies to their data. If a mart hasn't incorporated a load, its coverage must not advance past what the mart holds.
- Dipper reads coverage through [Cube](../docs/cube-conventions.md#coverage). A query combining sources uses the oldest coverage as its `asOf` and reports unknown if any source's coverage is unknown. `freshness.list` shows freshness only for sources behind cubes the person can query.
- Without coverage, whether the model has no coverage cube, no source has a row in one, or Cube can't run it, Dipper shows no freshness anywhere: no "As of" and no mention of freshness to the AI model. A coverage cube Cube can't run fails no query: Pipelines makes `pipelines.coverage` on a source's first publish, so until then the cube reads a relation that isn't there.
- **Nobody writes the coverage cube by hand.** For a client whose loads run in Pipelines, one with a `client.yaml`, Dipper writes `model/cubes/coverage.yml` over `pipelines.coverage`, in the warehouse's SQL, for Dipper's own group only. [`pnpm client:new`](client-zero.md#a-new-client) puts it in a new client's repo. For a client that has none, publishing a cube's draft and `cube.change` add it in the same commit as a cube that names its sources, read from the database the cube's table names. A model that has a cube named `coverage`, or that file, keeps its own.

## Calendar

- Every client's Cube model has a [calendar cube](metrics.md#the-calendar-cube): one row per day, from SQL Cube runs in the warehouse. It reads no table, so Pipelines and dbt build nothing for it.
- **Nobody writes it by hand.** [`pnpm client:new`](client-zero.md#a-new-client) puts `model/cubes/calendar.yml` in a new client's repo, in the warehouse's SQL and the client's time zone. For a model that has none, publishing a cube's draft and `cube.change` add it in the same commit as the first cube whose date they set. Dipper also writes each dated cube's join to it. A model that has a cube named `calendar`, or that file, keeps its own.

## US metros

- The `geo` cube has one row per US metropolitan area in the 50 states and DC. It pairs five-digit metropolitan CBSA codes with Census population estimates for 2020 and 2024. It needs no warehouse writes, loads or mapping service.
- [New clients](client-zero.md#a-new-client) start with `model/cubes/geo.yml`. For an existing client, a developer can preview an explicit join to `geo.metro_code` and add the cube and join in one commit. A model that has a cube named `geo`, or that file, keeps its own. A developer can also match US shipping destinations by private ZIP, city and state, or both. ZIP matching uses Census ZIP areas, not exact postal boundaries. Never expose the ZIP or guess a majority. Only a single consistent metro qualifies; show coverage and count conflicting, ambiguous, unmatched and non-metro orders separately.
- The public reference is available to everyone. Joining must not expose a personal or restricted source column. A map compares a metro's per-resident rate with the pooled rate across the mapped metros, not a national average.

## Lineage

`lineage.get` builds an end-to-end lineage graph for developers and the support account, from the chat, the CLI, and the Data page, never from external MCP.

- **Sources combined:** Dagster assets (when Dagster is configured and reachable), Pipelines cleaned staging tables, the dbt project's models and SQL `source()`/`ref()` relations, Cube models, views, and coverage freshness, plus live consumers visible to the caller (non-archived apps, caller-visible alerts, and Home).
- **Focused slices:** called without arguments it returns the full graph; given `node` (with optional `direction` and `hops`), it returns the connected neighborhood around that node.
- **When Dagster is off or unreachable:** `lineage.get` marks `dagsterConnected: false` with a plain explanation and still returns file-based dbt, Pipelines, Cube, and consumer lineage instead of failing.
- **When Dagster answers but its loads can't be read,** such as on a toolkit older than Dipper supports, `dagsterWarning` gives the reason and no node built in Dagster gets a health, rather than one that looks fine.

## Python/TS boundary

The TypeScript core never imports Python. Python runs only in the [sandbox](sandbox.md): a code run, or a [statistics](statistics.md#runtime) command, which hands its query results to a fixed method there. Neither has warehouse access.
