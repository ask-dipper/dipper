# Dagster conventions

Dipper ships no loaders or Dagster service. It can list and start tagged jobs, load their past days, and switch their schedules on and off, through the API of an external [Dagster](https://dagster.io) instance. The operator owns the jobs, schedules, and source credentials.

This page says how to connect one. If you leave `DIPPER_DAGSTER_URL` unset, `load.*` commands say loads aren't set up. Queries and freshness still work through Cube ([Cube conventions](cube-conventions.md)).

[Dipper Connectors](../../connectors/README.md) follows these conventions. Any external Dagster that follows them works the same way.

| Convention | What it gives | Without it |
| --- | --- | --- |
| [Connection](#connection) | Dipper can list and start loads | `load.*` says loads aren't set up |
| [The startable tag](#the-startable-tag) | Dipper may start the job | Dipper never lists or starts the job |
| [Job roles](#the-startable-tag) | A source load or model build is distinct from other jobs | On stacks that promise roles, Dipper excludes jobs missing one |
| [Descriptions](#descriptions) | People and the agent know what a load and each setting does | Names alone |
| [Settings](#settings) | A run can be given a window or another choice | The load takes no settings |
| [The dataset tag](#the-dataset-tag) | People and the agent know where a load's rows land | The load names no dataset |
| [Runs](#runs) | A queued run says why it waits and behind what | It says only that it is queued |
| [Permissions](#a-start-only-connection) | Dipper offers only the schedule changes and cancels the connection allows | A Dagster with no limits allows all of them |
| [History](#history) | Dipper loads a load's past days and skips those loaded | The load has no history to load from Dipper |

## Connection

- **Address.** Set `DIPPER_DAGSTER_URL` to the Dagster webserver's address, such as `http://127.0.0.1:3000`. Dipper calls `/graphql` under it.
- **Keep the API private.** Open-source Dagster's API has no sign-in: whoever reaches it can start any job. Publish it only where the app server reaches it, never on a public address. Dipper's own roles decide who starts a load.
- **Version.** Dipper is tested against Dagster 1.13.

## A start-only connection

A team can let Dipper start its refresh job and keep the schedule and cancellations to itself. The tag below can't do that: it says which jobs Dipper may start, not what else the connection allows. The service at `DIPPER_DAGSTER_URL` sets the limits, and reports them through the permission fields Dagster's own API already has:

| Field | When it is false |
| --- | --- |
| `hasStartPermission` and `hasStopPermission` on a schedule's `scheduleState` | If either is false, Dipper never changes that schedule: not its switch, cadence, time, or calendar. `load.list` marks it `switchable: false`. |
| `hasTerminatePermission` on a run | Dipper never cancels that run. The run commands mark it `cancelable: false`. |
| `hasCancelPermission` on a backfill, and `hasTerminatePermission` on its runs | If any is false, Dipper never stops that history load. `load.history` marks it `cancelable: false`. |

- **What people see.** The Data health page shows the schedule as plain words and the run without Cancel. The chat says whoever runs that Dagster changes it there, and asks nobody to allow it. The commands refuse with `forbidden` on every surface, before anything is sent.
- **The service must refuse too.** Dipper's checks cover people using Dipper, not whoever else reaches the address. Have the service refuse `startSchedule`, `stopRunningSchedule`, `terminateRun`, `terminateRuns`, and `cancelPartitionBackfill`, answering `UnauthorizedError` as Dagster does. Dipper reports that as `forbidden`, even when the fields said the change was allowed.
- **What it must allow.** Reading, and `launchRun` for the jobs it shares. Allow `scheduleDryRun` too, which starts nothing, if people should be able to use **Run now** on a schedule's row. Without it, start the load without naming a schedule.
- **Open-source Dagster has no such mode.** Its webserver reports every permission as true, and with `--read-only` reports them all as false and refuses starts too. Use a Dagster with per-user permissions, or a gateway in front of the webserver. A gateway that only blocks the mutations isn't enough: it must also answer the fields above as false, or Dipper offers controls that then fail.
- **Leaving a field out isn't an answer.** Dagster 1.13 has them all, so Dipper reports a reply without one as an error instead of guessing.

To disconnect, unset `DIPPER_DAGSTER_URL`. Reports read Cube, so they and the Cube files stay as they are.

## The startable tag

A job that a person or a tool may start by hand carries `analytics/startable`. A source load can also declare its role:

```python
tags = {"analytics/startable": "true", "analytics/job-role": "load"}
```

- **Tag only what is safe to repeat.** A load that brings a source up to date is, partitioned or not, when a run started with no partition does the obvious thing. A job that purges records, or one that can't run without a partition, is not.
- **Trimming history is maintenance, not a load.** Dipper starts `source_history_trim` with a source, cutoff, and mode, never SQL or table names. For apply it passes the run IDs of the successful preview and `dbt_history_trim_check`. The contract lists supported sources and their `warnings` under `drop_jobs.jobs.source_history_trim`. An empty list means no extra warnings. A missing entry blocks preview and apply. A calendar mismatch reports `refusal_kind: time_zone_mismatch` in failure metadata. The trim job takes its own `analytics/exclusive-resource` tag, which prevents it from running alongside a load of that source. Both trim modes are excluded from the general build sensor. Dipper tags apply runs with `dipper/trim-apply=<source>/<cutoff>` to rediscover their status when History reopens. The Dipper server also checks completed applies on startup and every minute, including when the web page is closed. It starts the linked `dbt_build` tagged `dipper/after-trim` with the committed receipt's run ID.
- **Deletions by name are the exception.** A job that deletes data may be tagged when it takes a name, never a table or SQL, refuses while anything still uses what it would delete, and `contract.json` lists it by name: Dipper Connectors' `source_drop`, `source_table_drop`, `source_check_drop`, `dbt_check_drop`, and `dbt_model_drop` (Dipper Connectors' ADRs 0061 and 0068). Dipper never lists them as loads, and starts one only from the command that owns it, such as `source.data.remove` or `draft.discard`.
- **Confirming an emptied table is maintenance, not a load.** A load that refuses an empty key listing fails with `refusal_kind: source_emptied`, `source` and `table` in its metadata, and Dipper then offers to confirm it. Dipper starts `source_table_empty` with that source and table and a `mode`, and for apply the `preview_run_id`. The `confirm_empty_table` step reports the source, table and mode, and a `removed:<table>` count for each table. An older Dipper Connectors has no such job: Dipper says to upgrade it.
- **Recording copied history is maintenance, not a load.** The contract publishes `source_history_adopt` under `history_adoption`, with its settings and report labels, and Dipper refuses to start it where any it needs is missing. Dipper gives it a source, `first_day`, `last_day`, a `mode`, and where a person names them `tables` and `leave_out`. An apply repeats its preview's settings and adds `preview_run_id`. Dipper tags a preview `dipper/adopt-asked`, a hash of those settings, and an apply must match it. The `adopt_history` step reports `source`, `tables`, `days`, `mode` and `absent_tables`, and `rows`, `empty_day_count`, `empty_days`, `unchecked` and `recorded` once a table, as `rows:<table>`. Dipper reads that report uncut and refuses one that is incomplete. An apply logs an event for each day of each table first, so its report can lie beyond the events Dipper reads. Dipper then reads `mode` from the run's settings and says the days are recorded, without their counts. An older Dipper Connectors has no such job: Dipper says to upgrade it.
- **Job roles.** Dipper Connectors declares `startable_jobs.role_tag: "analytics/job-role"` in `contract.json`. On a stack with that contract, every startable job needs that tag. Dipper refuses a contract without it, from a toolkit before 7.3.0, and says which version to pin. It also refuses a contract whose `format` it doesn't know, and one whose `startable_jobs.role_values`, where present, lacks `load` or `build`. Dipper lists only `load` for a source or pipe and `build` for a model build. A missing, conflicting or other role (including `lookup`, `check` or `maintenance`) excludes a job even if it has a schedule or a dataset. A role alone never grants permission to start a job. Dedicated commands still own checks, lookups and drops.
- **Independent stacks.** With no contract set, Dipper still honors explicit roles. For untagged jobs, Dipper recognizes `dbt_build` and client pipes. Other startable jobs need a dataset tag, day partitions or a schedule. Mark scheduled maintenance explicitly so it isn't mistaken for a source load. The same rules apply to listing, starting, switching schedules and loading history.
- **Keep checked dbt files unchanged when Git commits them.** `draft.check` gives Dipper Connectors the drafted files before Git applies any working-tree filters. Client repos must not use Git filters or other commit-time conversions that change the contents of those files.
- **One name, `dbt_check`.** Dipper starts this job for drafts and prepared projects. It is never listed as a load. Its op takes `ref` and `name` and reports `commit`, `namespace`, `failed`, `nodes`, `step`, and `problems` on success or failure. Dipper Connectors after 8.2.0 lists these labels in `contract.json` under `dbt_jobs.metadata`.
- **Build scope.** Where the connector contract lists `dbt_jobs.scope`, Dipper sends the run tag `analytics/dbt-scope=changes` for model, seed and snapshot checks and their publication builds. A check waits for the project writer, then uses the last compatible build. If selection is unsafe or no runnable change is found, the check stops before replacing scratch. Publication includes pending loads. If it cannot select safely, the commit stands and the run explains how to recover. Only project-wide checks request `analytics/dbt-scope=project`. A manual Build models still runs the normal project build. Older connectors may ignore these tags and build the whole project.
- **A prepared project.** To offer a reviewed import for testing, point the client repo’s local `dipper/project-check` branch at its commit without checking it out. Review the entire project, including packages, macros and hooks, before doing this: dbt runs its code with the warehouse connection. A developer sees `projectCommit` on Build models in `load.list` and starts `dbt.project.check` with that full commit ID. The command refuses if the branch moved. It uses the current source settings, not settings from the branch, and sends the commit ID as `ref` and `project_<first 20 characters of the ID>` as `name`. A repeat replaces this commit’s scratch build. Follow the run with `run.wait`. This neither publishes the commit nor counts as a check of any draft.
- **Publishing a prepared project.** To publish an import, prepare one commit directly on top of the client repo’s current `main`. Change only regular SQL and YAML files under `transform/`. The check carries `dipper/dbt-draft=project/<full commit ID>`, distinct from a model name. When the latest full check passes for this commit, `load.list` shows its run ID as `projectCheck`. Review the scratch results. With the developer’s confirmation, pass that ID as `check` and `projectCommit` as `commit` to `dbt.project.publish`. Dipper verifies both, refuses local project or source settings edits, fast-forwards `main` to the reviewed commit without pushing, and requests `dbt_build`. If the build fails or cannot start, the project stays live. If `main` moves before publication, prepare and check the project again.

## Descriptions

Give each tagged job a description, and each of its settings one. `load.list` returns them as written, and they are what a person reads before starting a load and what the agent reads to choose one.

## Settings

A load's settings are the config fields of the job's ops. Dipper reads each field's name, description, kind, and whether it is required.

```python
class LoadConfig(dg.Config):
    start: str | None = Field(default=None, description="Start of a window to reread.")
    workers: int | None = Field(default=None, description="Concurrent readers, at least 1.")
```

- **Kinds.** Dipper passes text, numbers, and true or false. A field of another kind, such as a list, can't be set from Dipper.
- **Make the bare run useful.** A load started with no settings should do the obvious thing, such as reading from where the last run stopped until now.
- **Flat names.** People give settings by name, and Dipper places each under the op that takes it. Two ops that take a setting of the same name both receive the value.
- **Bad values.** Dipper refuses a setting the load doesn't take, or a value of the wrong kind, before it asks Dagster. When Dagster refuses a run's settings, Dipper names the settings and never their values.

## The dataset tag

A load can name the dataset its rows land in, which is the schema's name in the warehouse:

```python
tags = {"analytics/startable": "true", "analytics/dataset": "raw_klaviyo"}
```

- **A plain name only.** Letters, digits, and underscores. Dipper leaves out any other value, so the tag never carries an address or a login.
- **`load.list` returns it** as the load's `dataset`. The database it is in is the warehouse's ([data stack](../concept/data-stack.md#what-dipper-knows-of-the-warehouse)).

## Schedules

Dipper lists each schedule of a load's job with its name, description, cron line, time zone, and whether it is running, and switches it on or off (`load.schedule`), for developers, where [the connection allows it](#a-start-only-connection). It never switches a schedule whose job isn't a load.

- **Describe each schedule.** People read the description to tell a refresh from a daily or weekly audit before they switch or inspect one.
- **Stopped schedules show as Off.** A schedule shipped stopped is switched on from the Data health page or the chat when the client is ready.
- **A run started by hand ends now.** `load.start` with a schedule starts the run that schedule would start. Dipper asks Dagster for a dry run and passes its settings, tags and selected tables to the manual run. Dipper Connectors ignores automatic timing, pauses, exclusions and dependencies for this request. A manual audit can run while its refresh is off. A manual refresh returns the current window, leaving separate repairs to the scheduler. Dipper refuses a dry run with multiple requests rather than starting just the first one. Dipper Connectors still checks whether a refresh is busy and doesn't mark a dependency start as used. A schedule that hands its tick to the run as the end of a window must use now when the tick is later than now, or the run saves progress past rows that don't exist yet.
- **Next run.** A load's next run is its earliest eligible start. Never count a skipped date, a pause, an audit waiting for its refresh, or a dependency check as a start. A stopped schedule counts for nothing, so a load whose schedules are all stopped reads "Not scheduled" on the Data health page.

Dipper reads `analytics/schedule-role` to order schedules. Each switch stands alone. An enabled audit waits while its refresh is off. Changing a frequency never writes a switch. It changes how often a schedule runs ([data stack](../concept/data-stack.md#changing-how-often-a-load-runs)) only where `analytics/cadence-setting` and `analytics/cadences` say `client.yaml` sets it, and its time of day ([data stack](../concept/data-stack.md#changing-when-a-load-runs)) where `analytics/time-setting` names either a timed refresh's `at` or an audit schedule's `audits.<slot>.at`:

| Tag | Value |
| --- | --- |
| `analytics/schedule-role` | Optional schedule role: `refresh`, `daily_audit`, or `weekly_audit`, which Dipper Connectors after 8.2.0 lists in `contract.json` under `schedule_tags.role_values` |
| `analytics/cadence-setting` | The setting's path, such as `sources.shopify_orders.schedule.refresh` |
| `analytics/cadences` | The cadences the client may name, fastest first, separated by spaces |
| `analytics/time-setting` | Where the time of day goes, such as `sources.shopify_orders.schedule.at` or `sources.shopify_orders.schedule.audits.daily.at` (`HH:MM`, quoted, in the reporting time zone) |
| `analytics/calendar` | Optional. `{}` enables advanced controls on a preset. Otherwise JSON with the original preset cron (`cron`), reporting zone (`zone`) and the applied calendar (`value`). |

- **Custom timing.** Only a schedule with the calendar tag and a supported settings path can take a calendar. Replace the final `refresh` or `at` with `calendar`, including under `audits.daily` and `audits.weekly`. The schema is `client_yaml.calendar` in Dipper Connectors’ contract. Dipper Connectors keeps the schedule name and switch, compiles the windows into cron times, and checks exclusions, pauses and dependencies at execution. A dependency schedule checks every minute and tags dispatched runs with `analytics/dependency-day` (schedule name and local date). Never present that interval as the load's frequency. Only regular runs satisfy dependencies, so an audit can wait for its own refresh.
- **Skip the next start.** Dipper requires more than a minute to activate a skip. If verification finishes at or after the reviewed start, Dipper tries to restore the batch and warns that the run may have started.
- **Reload reads the file.** Dipper commits `client.yaml`, asks the schedule's code location to read it again and checks the resulting schedule. Dipper Connectors [restarts its code server](#reloading-code-locations). For a location that reloads in place, use `dagster code-server start`.

## Reloading code locations

Dipper checks the running workspace before each change. Older Dipper Connectors releases and external Dagsters without a restart marker keep using `reloadRepositoryLocation`. A bare `dagster api grpc` server keeps its definitions on that call.

A location opts into restarts by publishing `analytics/reload` with value `restart` in its `displayMetadata`. Only advertise this when the service automatically starts a fresh server after a clean shutdown and can restart again after invalid definitions. Dipper Connectors publishes this pair as `code_location_reload` in `contract.json`.

For a marked location Dipper calls `shutdownRepositoryLocation` once. It waits up to a minute for a new `versionKey` and healthy definitions in the same location, then verifies the requested change. The webserver and daemon stay up. Running jobs continue in their own containers. A new start may have to wait until that location is available again. Dipper needs no Docker access.

If a schedule falls in that gap, Dagster may briefly report a failed tick and retry it about a minute later. Check the original tick and run history before starting a manual replacement.

## What Dipper adds to a run

Each run Dipper starts carries two tags, so Dagster's run history shows who started it and from where:

| Tag | Value |
| --- | --- |
| `dipper/started-by` | The person's email |
| `dipper/surface` | `web`, `chat`, `mcp`, `cli`, or `schedule` for a build Dipper starts by itself |

The run waits its turn in Dagster's queue like any other.

## History

Dipper loads a load's past days (`load.history`, `load.history.preview`, `load.history.start`, `load.history.cancel`, [data stack](../concept/data-stack.md#history)) where the load's job keeps tables by day:

- **Daily partitions.** Give the job's assets that are kept by day a daily time-window partition, keyed `YYYY-MM-DD`, in the client's reporting time zone. Dipper reads the days as the job's partition keys, first to last, and never works out a date itself, so today is a day only when the partitions include it (`end_offset=1`). A job with no daily partitions has no history in Dipper. `load.list` marks a load `byDay` when its repository has a partition set for its job, which Dagster makes for a job with partitioned assets, so give partitions only to jobs that keep tables by day.
- **Days per run.** A backfill policy on those assets sets the most days one run loads, such as `dg.BackfillPolicy.multi_run(7)`. Without one, each run loads one day.
- **Only the tables kept by day.** A history load selects only the job's assets with daily partitions. Tables the job reads whole, in the same job, are left to the load's own runs.
- **Loaded means materialized.** A day is loaded when every asset of the job with daily partitions has it materialized.
- **Partial copies.** Dipper Connectors jobs with the `load` role support selecting a subset of their daily assets. Unless asked to reload, Dipper leaves out each asset already materialized for every selected day. One selection applies to the entire backfill. Jobs without that role keep the full selection.
- **Tags.** Dipper adds `dipper/started-by` and `dipper/surface` to the backfill, as to a run ([above](#what-dipper-adds-to-a-run)), and Dagster puts them on each of its runs. Its title names the load, and its description the days.
- **Stopping.** Dagster's cancel of a backfill only stops new runs. Dipper also stops the backfill's queued and running runs.
- **The schedule.** A refresh schedule that skips its tick while a run of its job is queued or running, as Dipper Connectors' does, waits for the history load to end.

## Sources from the library

Dipper turns sources from Dipper's standard library on and off (`source.list`, `source.key.form`, `source.add`, `source.remove`), for developers, and for admins too where it is a key (`source.key.*`), when two settings name where the library is:

| Setting | Value |
| --- | --- |
| `DIPPER_CONNECTORS_CONTRACT` | The `contract.json` of the toolkit version the client pins, such as `/opt/analytics/contract.json` from its image |
| `DIPPER_SOURCE_SETTINGS_DIR` | Dipper Connectors' settings folder as the app server sees it: the folder mounted at `/run/secrets/sources` (`SOURCE_SETTINGS_HOST_DIR` in Dipper Connectors' compose files) |

- **The library.** Dipper lists the sources `client_yaml.settings.sources` names, each with its settings file from `secrets_folder.files`, its form from `secrets_folder.forms`, and the shape of its block in `client.yaml` from `client_yaml.blocks` (Dipper Connectors' ADR 0048). A file with no form is set up by hand.
- **Named connections.** A source whose file is `<source>_<connection>.json`, such as BigQuery, VeraCore, or Google Sheets, is set up one connection at a time: `source.key.form`, `source.key.set`, and `source.add` take the connection's name, which fills in its file (`bigquery_vendor.json`), its block (`sources.bigquery.vendor`), and its load (`bigquery_vendor_load`).
- **The key.** The form names the hosts the key goes to. What a person enters goes from the form to `source.key.set` and into the settings file, readable only by its owner by default (or by the owner and the [workspace’s Dagster group](new-client.md#share-source-credentials-with-dagster)), and nowhere else: the agent, external MCP, and logs never see it. Beside it, `.dipper/<file>` notes who set it, when, and the hosts they confirmed, which is all Dipper shows. `source.key.remove` deletes both, a pipe's too once `source.pipe.remove` has unpublished it, and is refused while `client.yaml` turns on a source or lists a pipe that reads the file.
- **Turning one on.** The key comes first: Dagster refuses to load a code location where `client.yaml` turns on a source without its settings file. `source.add` then adds the source's block to `client.yaml` with its settings (such as Loop Returns' `shop_id`, a BigQuery connection's tables, or the Google Sheets tabs) and its schedule, off as Dipper Connectors ships it. It checks the block against its shape before it commits as the person, so a wrong value is refused with the setting's path, then reloads the code location the other loads live in until the source's load shows. Where Dagster still can't load it, Dipper takes the block back out.
- **Turning one off.** `source.remove` takes the source's block out of `client.yaml`, commits as the person, and reloads until the source's load is gone. Where Dagster can't load the client without it, Dipper puts the block back. It relies on Dipper Connectors for three things. A source's jobs and schedules leave Dagster with its block. Its staging models are enabled by `'<source>' in env_var('ANALYTICS_ENABLED_SOURCES').split(',')`, where `<source>` is the block's name, such as `shopify_orders` or `bigquery.goodday`, and `staging.by_source` keys them by the source, or by the connection for a named one. A source with named connections may instead have one set of staging tables for all of them, keyed by the source, such as VeraCore's `stg_veracore__*` with a `connection` column: those stop building only with the source's last connection, so Dipper checks the models that read them only then. Its jobs are its loads in `startable_jobs.by_source` or are named `<source>_…` or `<source>_<connection>_…`, such as `shopify_orders_history`. Dipper refuses while a run of those jobs is queued or running, or while a client model reads the staging tables, unless the model's SQL config uses the same `enabled` test.
- **Per-tab jobs.** Use the installed contract, not the toolkit version string. With `google_sheets_<connection>_load`, one job runs the whole connection. With `google_sheets_<connection>_<table>_load`, match the *configured pair* in `client.yaml`, not the longest job prefix. If two pairs generate the same job name, a change that relies on its ownership is refused. A tab inherits the connection schedule until its own `tables.<table>.schedule` replaces the whole schedule. If the cadence or time tag points to the connection, write the selected tab's override, not the shared setting. On table removal its job disappears; on addition the new job appears.
- **The tables of a connection.** A source that loads tables a person names lists them as `tables` in its block, `sources.<source>` or `sources.<source>.<connection>`, one entry per raw table holding that table's settings: a BigQuery or Snowflake table's window column and key, a Google Sheets tab's `spreadsheet_id` and `tab_id`, with an optional `daily_snapshots`. `source.table.add` and `source.table.remove` change only that map, check the block against its shape, commit as the person, and reload every code location. Dagster accepts the change when each reloads without error and either the connection-wide load is still listed or, for per-tab loads, the added job appears or the removed job disappears; otherwise Dipper restores `client.yaml`. `source.table.data.remove` starts `source_table_drop` with `table`, written `<source>.<connection>.<table>`, once the source no longer lists the table. A lookup job says what a connection could load: `google_sheets_tabs` is startable, is never listed as a load, and exists whether or not `client.yaml` lists the connection. Its op takes `connection` and `spreadsheet_id`, reads with that connection's key, and reports `tabs`, a JSON list of `{tab_id, title}`, as metadata; a failure's description says why, such as a spreadsheet not shared with the key's account. `source.table.options` starts it as the person and reads that run by its ID. A key check says whether a table's merge key names one row: `bigquery_key_check` and `snowflake_key_check` are startable, are never listed as loads, and need the connection in `client.yaml` but not the table. Their op takes `connection`, `table`, `primary_key` as comma-separated columns, `window_column`, `first_day` and `last_day`, and reports only counts. `source.table.key.check` starts one as the person, and `run.get` reads its report. Where the block's shape has no `tables`, the commands say so. Where Dagster has no such job, they say to upgrade Dipper Connectors.

## Toolkit versions

`toolkit.get` tells a developer the toolkit version the client pins, from `TOOLKIT_VERSION` in the client repo's `toolkit.env`, and the release notes of each newer version. The notes come from Dipper Connectors' `CHANGELOG.md`, not Dipper's, at the path `DIPPER_CONNECTORS_CHANGELOG` names. Unset, `toolkit.get` gives the pinned version alone. A client may pin `nightly`, which Dipper Connectors moves to each push that passes its checks; then `toolkit.get` gives the newest release and the `## Unreleased` notes nightly carries beyond it.

- **What Dipper reads.** Each `## MAJOR.MINOR.PATCH` heading is a release, and the text under it is that release's notes, passed on as written. Dipper Connectors' release command refuses a version without that heading. Any other section is left out, and `## Unreleased` is read only for a nightly pin.
- **Breaking.** A release is breaking when one of its notes starts with `- Breaking:` (Dipper Connectors' `engineering-standards.md`).
- **Needs steps.** A release needs steps when a note is breaking, names an upgrade step, or lacks one. Only `Upgrade step: none` asks for nothing.
- **Which file.** The file must hold versions newer than the pin, so it is the changelog of Dipper Connectors' latest release or its main branch, never the one from the pinned version's commit. For a nightly pin, `pnpm client:restart` names the changelog at the nightly commit instead, so its `## Unreleased` notes are what the stack runs.

## Recovery after a refused reload

When Dagster refuses a preset, a newly listed pipe, or a cadence change, Dipper tries to undo the edit in `client.yaml` and reload Dagster. The command reports Dagster's first refusal, whether the file was restored, and whether the recovery reload succeeded, failed, or was skipped. If the file was restored and the recovery reload failed, Dagster's running configuration is unconfirmed. A refused pipe publish keeps its file and draft available for retry and preserves any listing that existed before publish.

## Runs

Dipper lists every run Dagster has in flight, of any job, and says why a queued one waits (`run.list`, [data stack](../concept/data-stack.md#runs)). It also cancels a run (`run.cancel`), for developers, where [the connection allows it](#a-start-only-connection). Neither needs the startable tag: a run waits behind backfills and checks too.

- **Use the queued run coordinator.** Dipper reads the queue's limits from Dagster's API: `max_concurrent_runs` and `tag_concurrency_limits`. It works out the order as the coordinator does, by the `dagster/priority` tag, then oldest first. With another coordinator, runs don't queue in Dagster and Dipper has nothing to explain.
- **Tags say what a run is for.** Dipper reads `dagster/partition`, `dagster/backfill`, `dagster/schedule_name`, and `dagster/sensor_name`, which Dagster sets, and the `dipper/…` tags it puts on runs it starts.
- **Log what a person would ask about.** `run.logs` shows developers a run's events: step starts and ends, what the code logged through Dagster's logger, and a failed step's error. A step that logs nothing while it works reads as silent, so log progress, such as rows loaded so far, where a step runs long. Never log a secret: Dipper masks what looks like one, as a second guard, not the first.
- **Report the rows a load wrote.** For a raw table, lineage shows an integer in the latest materialization's metadata as rows loaded: `dagster/row_count`. Report what the run wrote, not the table's size.
- **Say what a build did to each model.** A dbt build is one run, so `lineage.builds` reads its step's `model_results` metadata, on the output or the failure, as Dipper Connectors reports it ([below](#model-builds)).
- **Waits are guesses.** How long a job takes is how long its last run that succeeded took. A job that has never succeeded has no guess.

## Model builds

`lineage.builds` ([data stack](../concept/data-stack.md#model-builds)) reads the runs of `dbt_build` and the JSON metadata entry `model_results` on each run's step: on its output when it passed, on its failure when it didn't. `contract.json` lists the entry's format and codes under `dbt_jobs.model_results`, and Dipper Connectors' ADR 0122 says what each part means. Dagster keeps the history, so it lasts as long as the instance keeps runs; Dipper stores none of it.

An answer lists the project runs, the models and the attempts. `lineage.builds --model fct_attribution` on a synthetic day gives:

```json
{
  "since": "2026-11-17T18:00:00.000Z",
  "until": "2026-11-18T18:00:00.000Z",
  "timezone": "America/New_York",
  "available": true,
  "gap": "1 of 8 project runs left no report, as one that was stopped partway does. What they built is unknown and isn't counted.",
  "runs": [
    {
      "id": "build-3",
      "status": "succeeded",
      "cause": "loads",
      "loads": ["orders_load", "touchpoints_load"],
      "attempt": { "of": "build-2", "number": 2 },
      "askedAt": "2026-11-18T09:20:00.000Z",
      "startedAt": "2026-11-18T09:21:00.000Z",
      "endedAt": "2026-11-18T09:31:00.000Z",
      "queueSeconds": 60,
      "elapsedSeconds": 600,
      "modelSeconds": 710,
      "missingDurations": 0,
      "evidence": "complete",
      "scope": "changed_inputs",
      "counts": { "built": 3, "failed": 0, "skipped": 0, "unchanged": 1 },
      "tests": { "passed": 22, "warned": 1, "failed": 0, "skipped": 0 }
    }
  ],
  "models": [
    {
      "node": "model:fct_attribution",
      "name": "fct_attribution",
      "kind": "table",
      "stored": true,
      "builds": 2,
      "failures": 0,
      "skips": 1,
      "unchanged": 4,
      "latest": "built",
      "lastSuccess": { "at": "2026-11-18T09:30:00.000Z", "run": "build-3" },
      "usualSeconds": 400,
      "samples": 2,
      "modelSeconds": 800,
      "missingDurations": 0
    }
  ],
  "attempts": [
    {
      "node": "model:fct_attribution",
      "run": "build-3",
      "status": "built",
      "startedAt": "2026-11-18T09:24:00.000Z",
      "endedAt": "2026-11-18T09:30:00.000Z",
      "seconds": 380,
      "why": ["new_load"],
      "newLoads": [
        { "load": "orders_load", "run": "orders-2", "endedAt": "2026-11-18T09:00:00.000Z" },
        { "load": "touchpoints_load", "run": "touchpoints-1", "endedAt": "2026-11-18T09:08:00.000Z" }
      ],
      "loadsKnown": true
    }
  ],
  "loads": [
    {
      "load": "orders_load",
      "run": "orders-6",
      "status": "failed",
      "startedAt": "2026-11-18T13:40:00.000Z",
      "endedAt": "2026-11-18T13:44:00.000Z"
    }
  ],
  "truncated": false,
  "attemptsTruncated": false,
  "loadsTruncated": false
}
```

(The seven other runs, the two other attempts, and most loads are cut here.) Where nothing is on record, the lists are empty and `gap` says why:

```json
{
  "available": false,
  "gap": "This workspace has no Dagster, so no builds are recorded.",
  "runs": [],
  "models": [],
  "attempts": [],
  "loads": [],
  "truncated": false,
  "attemptsTruncated": false,
  "loadsTruncated": true
}
```

- **What each number counts.** `builds` counts successful builds of that model that ended in the window. `usualSeconds` is the median of those that recorded a time, and `samples` how many did. `modelSeconds` adds the successful and failed attempts that recorded one, and `missingDurations` counts those that didn't. A skipped model took no time. A run's `modelSeconds` covers the whole run, also the part before the window.
- **What is cut.** `truncated` means more project runs than fit, at most 800, so the counts cover only those listed. `attemptsTruncated` means more attempts than `limit`: the counts cover them all. `loadsTruncated` means `loads` may miss some.
- **Fixtures.** `packages/core/src/test/build-day.ts` is the synthetic day above, for a view or a test to draw from.
