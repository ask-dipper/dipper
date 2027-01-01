# Ingestion

Owns dlt source extraction and loading, ingestion state and recovery, and the
ingestion Dagster code location. This independent Python project owns its
`src/`, `tests/`, dependency declarations, and uv lockfile.

```sh
./scripts/platform local check ingestion
./scripts/platform local dg ingestion list defs
```

Run commands from `connectors/`. Checks exercise an installed wheel,
strict typing, formatting, dependency compatibility, and blocked sibling imports.
The `scaffold_check` job verifies non-root execution in an isolated run directory
without a Docker socket.

Before changing the dlt pin, verify the recovery assumptions and rerun
all tests listed in [ADR 0099](../../docs/adrs/0099-finish-interrupted-dlt-normalization.md).

The runtime and check images set `DLT_USE_JSON=simplejson` before importing
dlt. Its dependency on orjson remains in the lockfile. The setting keeps
[the affected parser](https://osv.dev/vulnerability/PYSEC-2026-4403)
out of ingestion, including fresh run containers. Keep that setting on any
custom ingestion image. Existing typed JSON state remains readable. A
change in JSON spelling can produce one extra state version.

## Pages

| Page | What it covers |
| --- | --- |
| [Client configuration](docs/client-configuration.md) | The `client.yaml` blocks each source reads, schedules and lanes |
| [A client's own pipes](docs/pipes.md) | Pipes a client keeps in its repository: checks, loads, Python resources |
| [Adding a source](docs/adding-a-source.md) | Everything a new source needs, in order |
| [Volume rehearsal](docs/volume.md) | Measure a busy read, an overlap, a correction and recovery against a clean rebuild |

[Getting source credentials](docs/credentials/README.md) says where each
settings file goes and how to get what goes in it. To provision or rotate
a folder for a writer with only a public key, see [encrypted source
settings](../../docs/encrypted-source-settings.md).

## Source guides

Each source has a page of its own in [`docs/sources/`](docs/sources/), named
for the system it reads. Sources that share one system may share a page, as
the four Meta Ads sources and the Shopify report sources do. `contract.json`
lists every source name under `client_yaml.lanes`.

## Reading a load attempt

Each `kit.windowed.load` writes one `Load timing:` JSON line to the progress
log, not one per table. Example (milliseconds):

```json
{"source":"fixture","total_ms":22000,"recovery_ms":12000,"extract_ms":5000,"normalize_ms":3000,"load_ms":2000,"failed_phase":null}
{"source":"fixture","total_ms":100,"recovery_ms":null,"extract_ms":85,"normalize_ms":null,"load_ms":null,"failed_phase":"extract"}
```

Total is monotonic elapsed time from entering the loader to return or failure,
including setup, schema work and pruning. A 40-second wait from Dagster
queueing to launch is **separate**: the first example accounts for 22 seconds
of work, not 62 seconds at a vendor. Recovery measures opening writes with a
pending package, including cleanup. The remaining three times sum dlt collector
intervals for the **new** data only. Extraction includes generator work, HTTP,
retries and local writing, not necessarily the first request: constructing a
source can itself contact a provider. A missing phase is null, not zero.
Failures during setup, opening a pending package, constructing a source,
writing outside a known dlt step or finalizing are respectively `prepare`,
`recovery`, `source`, `write` or `finalize`. A killed process may have no final
line. Progress counts processed rows, not net inserts or proof of coverage.

With the single writer held, reopening discards unpublished extraction scratch
in dlt 1.31's isolated random directories, including an interrupted schema
save. If dlt published a normalized package but didn't finish removing its
extract, reopening verifies the published package before removing the
redundant input. Both scratch and redundant extracts move aside in one
rename so the next writer can resume an interrupted cleanup. dlt also
discards empty merges without publishing a package. Reopening finishes that
deletion only if no jobs or commands remain. It finishes
pending packages **before** reading new data, then removes completed job
payloads. Failed jobs and unknown layouts stay.
Until reopening, protect scratch as raw data. A committed write can predate
its coverage record: replay the unconfirmed interval, not just the next one.
The interruption tests exercise DuckDB, not a serving warehouse.

For a bucket-backed DuckLake, merges reuse immutable Parquet blocks from
earlier loads. New files and writes still go to the bucket.
See [cache storage and recovery](../../deploy/compose/README.md#ducklake-read-cache).

## Published coverage

Every source records how far its raw data is complete in `pipelines.coverage`,
one table in the warehouse beside the raw schemas, with one row per source
([ADR 0041](../../docs/adrs/0041-publish-source-coverage-from-ingestion.md)).

| Column | Meaning |
| --- | --- |
| `source` | The source, such as `shopify_orders` |
| `complete_until` | UTC instant. Every change the source made before it is loaded |
| `recorded_at` | UTC instant the source last published |

`complete_until` is not the newest row's time or the time a run finished. A
shop with no orders since Monday is still complete until a few minutes ago,
and a run that is catching up on history is complete only as far as it has
read. It says nothing about history before the source's configured start.

`kit.coverage.publish` writes the row. The Dagster consumer calls it after the loads its
claim describes have completed, and it refuses while a load package is
pending, so a row never claims data that is not there. A run that fails
leaves the earlier row. A row only moves forward, so rereading an older
window changes nothing. That includes a release that adds a windowed table
to a source: the source's row keeps its claim, though the new table holds no
history until a history load fills it, and the row moves on only once it
does. The record is written after the load, not inside it, because a dlt
load is not one transaction on DuckLake or Snowflake.

`pipelines.coverage` is a view. Each publish appends one row to
`pipelines.coverage_records`, and the view shows the furthest claim per
source. Sources publish at the same time, and DuckLake refuses concurrent
updates of one table; appends never conflict. Read the view, not the records.

For windowed tables, `kit.partitioned` checks that all earlier days through
the window end have loaded. For daily snapshots, coverage cannot pass the
start of the oldest required snapshot read. Weekly tables and snapshots
used only to prune deleted rows do not hold back this claim. Consult their
own materializations to see when they last loaded.

Each load also writes the load record, `kit.load_record`: which days each table
has loaded and how far into the day it read, in the `load_record` schema of the
stack's Postgres
([ADR 0123](../../docs/adrs/0123-keep-our-own-record-of-loaded-days.md)).
Planning still reads Dagster's materializations. In a stack's ingestion
container, `python -m analytics_ingestion.defs.load_history import` copies
them into the record, and `compare` in its place lists what differs.

On the local target each source loads its own DuckDB file, and each file holds
its own `pipelines.coverage` with that source's rows.

Coverage has not run on Snowflake. The tests cover local DuckDB and a DuckLake
with a file catalog. A file catalog admits one process, so they cannot show
sources publishing together. For that, run the concurrency check in the
ingestion container of a development target, whose DuckLake has a Postgres
catalog:

```sh
python -m analytics_ingestion.kit.coverage_check
```

Four processes publish at once to a `connectors_coverage_check` schema, which
the check drops afterwards. It exits with an error if a publish fails or a row
is wrong. Run it after a change to `kit.coverage`, and before a client's first
load on a new kind of warehouse. Nothing prunes `coverage_records` yet;
`source_drop` deletes the records of a source it deletes.

## Jobs that may be started by hand

A job that a person or an outside tool may start carries the tag
`analytics/startable: "true"` (`analytics_client_config.run_tags.STARTABLE`,
[ADR 0042](../../docs/adrs/0042-ship-a-contract-with-each-release.md)).
Dagster's API reports each job's tags, description and run settings, so a
tool can list the tagged jobs and build a run without knowing the toolkit.

Every startable job also carries `analytics/job-role`, recorded as
`startable_jobs.role_tag` in `contract.json`, with every role a job can have
under `startable_jobs.role_values`. Use the role, not a job's name,
schedule, dataset or queue lane, to tell a load from other work. A load also
carries `analytics/loads-raw`, which the build after loads reads
([ADR 0101](../../docs/adrs/0101-keep-a-role-tag-and-a-raw-data-tag-on-every-load.md)). A role alone
does not make a job startable. `raw_look` accepts a dataset only when a
startable job with the `load` role names it.

| Job role | Jobs |
| --- | --- |
| `load` | `function_results_load`, where `ANALYTICS_FUNCTION_RESULTS` names the folder another tool leaves tables in ([ADR 0122](../../docs/adrs/0122-load-results-another-tool-leaves-in-a-folder.md)), a client's published pipes and every source's load: `shopify_orders_load`, `loop_returns_load`, `roster_load`, `bigquery_<connection>_<table>_load`, `snowflake_<connection>_load`, and each kit source's job, such as `klaviyo_load` |
| `lookup` | `raw_look`, and each job a source declares beside its loads (`defs/source_jobs.py`), such as `google_sheets_tabs` and `bigquery_key_check`. They only read ([ADR 0055](../../docs/adrs/0055-look-at-a-raw-dataset-through-a-job.md), [ADR 0068](../../docs/adrs/0068-name-a-google-sheets-tab-by-its-id.md)) |
| `check` | `source_check`, which loads a draft pipe's sample into its own `check_<name>` dataset when `ANALYTICS_CLIENT_REPO` is set ([pipes](docs/pipes.md)) |
| `maintenance` | `source_drop`, below, `source_table_drop` for one table a connection no longer lists ([ADR 0071](../../docs/adrs/0071-list-and-drop-a-connections-tables-one-way.md)), `source_history_adopt` for [days copied from another pipeline](docs/adopt-copied-history.md), `source_history_trim` for a confirmed date cutoff ([ADR 0065](../../docs/adrs/0065-trim-history-through-reviewed-named-jobs.md)), `source_table_empty` for a table [confirmed as empty at the source](docs/confirm-an-empty-table.md), and `source_check_drop` for a pipe check's scratch dataset ([pipes](docs/pipes.md)) |
| Not startable | `scaffold_check`, `raw_upgrade` |

A tagged job is a load that is safe to repeat, a lookup that only reads, a
check that writes only its own scratch dataset, or a deletion that refuses
while what it deletes is in use. Every tagged job has a description, and each
of its run settings has one. A source that `client.yaml` does not list
registers no job. The toolkit's `contract.json` records each source's jobs, and
`tests/test_contract.py` lists the jobs that no source brings.

## Trimming a source's older history

`source_history_trim` reviews and applies one source's cutoff on DuckLake or
DuckDB. A source supports it by its declaration's `history_trim`, which names
the rows before a cutoff (`kit.history_trim.HistoryTrim`); today those are
Shopify orders and the sessions, landing pages and inventory history reports.
The job, the load guard and the receipts read nothing else about the source. Its dbt check refuses projects that do not
declare the source or that keep its history in an incremental model or snapshot.
If a cutoff is saved but the deletion is not verified, loads pause for that
source. Once its apply run ends, review the saved cutoff again before retrying.
A committed warehouse receipt prevents a later configuration from lowering or
removing the cutoff. Keep a Dipper Connectors version that understands `retain_from`
after the setting is saved; older versions can refuse to load the configuration.

## Deleting a source turned off

A source turned off keeps its raw data, dlt's state and its coverage, so it
would resume, not start over, if turned on again. The startable job
`source_drop` takes the `source`'s name: a source of the toolkit's such as
`klaviyo`, `bigquery.<connection>`, `snowflake.<connection>`, or a client pipe that the client
repository's latest commit, or any commit before it, has
([ADR 0061](../../docs/adrs/0061-delete-data-through-named-jobs.md)). It finds
what the source owns in `analytics_ingestion.source_data`, never from loaded
jobs, and deletes its raw dataset, the toolkit's staging views of it
(`stg_<source>__<entity>` in `<environment>_staging`), dlt's state folder, its
rows in `pipelines.coverage_records`, its days in the load record and its
assets' materializations; for a
pipe also its check scratch `check_<name>`. The coverage view then has no row
for the source, and a new load publishes a first claim, as a new source does.
On the local target it deletes the source's DuckDB file and removes its staging
from dbt's separate warehouse file, even if the raw file is already gone.
Only the staging names listed for the source in the release's `contract.json`
are removed. Client models with the same prefix stay. Local cleanup targets
`local_staging`, not the separate namespaces of manual dbt builds.
Staging shared by named connections stays until the last connection is off.

It refuses a name it doesn't know, a source `client.yaml` turns on, a source
another one turned on writes beside, and a source with a run of its jobs, or
for a pipe a `source_check` of it, queued or running. The run's failure
description tells the caller why it refused. On success its run metadata says
what it deleted, by kind; run again, it finds nothing and says so. It queues
in the work lane with the `dbt_project` exclusive resource and never retries.
Where the source has staging to remove, the job starts a fresh read-only
`dbt_staging_owners` check. If a client model claims a published staging name
(including by alias), it names the model and deletes nothing. If Dagster
cannot verify the current project, or the project changes during the check,
retry once it is available and stable. The job also checks the existing objects
before deleting any: each must be a view marked by the matching toolkit model.
An unmarked view (including one from an older release) or a table stops the
whole drop. Inspect that object before moving or removing it; retrying alone
does not establish ownership. The caller starts only `source_drop`.

## Raw data after an upgrade

A release can declare a raw column that a client's tables don't have yet
([ADR 0066](../../docs/adrs/0066-add-declared-raw-columns-after-an-upgrade.md));
dlt adds such a column only on the source's next load, and until then a dbt
build that reads it fails. The `raw_upgrade` job adds it, and one sensor starts
the job
([ADR 0074](../../docs/adrs/0074-run-every-after-upgrade-step-in-one-job.md)).

The `raw_upgrade_after_release` sensor ships running, ticks every 30 seconds
and starts `raw_upgrade` for each enabled source whose declared columns changed
since that job last succeeded for it, including on a stack's first start. A
failed run is asked for again, up to three runs per change. Job and sensor
register while `client.yaml` turns on a source that declares its columns.

A `raw_upgrade` run takes one source. It loads no rows, so it starts no dbt
build. Its run metadata lists the columns added by table. It refuses a source
`client.yaml` doesn't turn on and a source that declares no columns. It holds
the source's `analytics/exclusive-resource` tag, as every job that writes a
source's data does (`kit.dagster.hold`): a run started without it takes it, and
refuses while a run of the source is queued or running. It also refuses a run
the sensor asked for before what the source declares changed; the sensor asks
again. It is not a startable job; to run it by hand, give it the source.

A release never renames a raw schema: a test refuses a new name, because
nothing would move the rows a client already loaded
([ADR 0106](../../docs/adrs/0106-keep-no-raw-schema-migration-code.md)).

### Declared columns

`raw_upgrade` adds to the source's existing raw tables the columns
`analytics_ingestion.declared_columns` lists that they lack, with the types a
load would give them, all nullable. It creates no table and changes no column.
A source whose columns are inferred at load time (the registry's `inferred`
set) has none to add.

A windowed load also puts each table's declared columns in the schema dlt
checks before loading, so a source that freezes its columns loads a column a
release newly declares, and still fails on one it doesn't declare.


## Contract

Ingestion's sections of the toolkit's `contract.json`
([ADR 0042](../../docs/adrs/0042-ship-a-contract-with-each-release.md)) list
the coverage relation, the tagged jobs with their run
settings, the roles a job or a schedule can have, each source's settings file
and, under `secrets_folder.forms`, the form for each file a person may fill in. `secrets_folder.encryption`
describes the [encrypted representation](../../docs/encrypted-source-settings.md)
of the same settings. `tests/test_contract.py` keeps them
equal to the code. After a deliberate change, review the diff and regenerate:

```sh
UPDATE_CONTRACT=1 uv run pytest tests/test_contract.py
```

## Settings forms

Each connector's `settings.py` defines the form a person fills in, such as
Dipper's key form ([ADR 0047](../../docs/adrs/0047-describe-each-settings-file-a-person-fills-in.md)).
It identifies which fields are secret, any patterns their values must match
and the hosts that receive them. The loader reads its settings through the
same `SETTINGS` object that `source_declaration.py` publishes. Choose BigQuery
and Snowflake tables and Google Sheets tabs in `client.yaml`.

## Raw schema snapshots

`tests/fixtures/raw_schema/<source>.json` lists every raw table a source
declares, with each column's dlt type and nullability. Shopify inventory
also includes dlt's own `_dlt_loads` schema because staging reads the time
of each completed batch. `tests/test_raw_schema.py` builds each from
`analytics_ingestion.declared_columns` and keeps it equal to the declarations.
It also writes `tests/fixtures/raw_schema_names.json`, which lists each current
schema and the names from before 2.1. Regenerating adds a new source, and the
test refuses a changed name. After a deliberate change, regenerate both files
from this folder, then the columns the transformations package reads, and
review the diff:

```sh
UPDATE_RAW_SCHEMA_SNAPSHOT=1 uv run pytest tests/test_raw_schema.py
python3 ../../scripts/raw_columns.py --write
```

The dbt sources list no columns of their own
([ADR 0107](../../docs/adrs/0107-declare-each-raw-column-once.md)). The shared
check `scripts/raw_columns.py`, which `scripts/platform ci check` and
`local check` run, fails when the generated file is out of date.
