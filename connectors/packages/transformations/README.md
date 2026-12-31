# Transformations

Owns the toolkit's dbt project, its models and tests, and the transformation
Dagster code location. This independent Python project owns its `src/`,
`tests/`, dependency declarations and uv lockfile. The dbt project,
`analytics_toolkit`, ships inside the wheel and the runtime image as a dbt
package that each client's dbt project installs; see
[client projects](#client-projects).

```sh
./scripts/platform local check transformations
./scripts/platform local dg transformations list defs
./scripts/platform local dbt parse --quiet
./scripts/platform local dbt build
```

Run commands from `connectors/`. The package check runs strict typing,
Ruff, pytest, dependency and import-boundary probes, Dagster definition checks,
`dbt parse`, the [model checks](#model-checks) and SQLFluff.
`scripts/platform local dbt` runs `analytics-dbt` with the selected client's
project as root and this checkout's toolkit as a package. Both are mounted
read-only; the command installs packages in a temporary copy of the client project.

## What the project contains

The project holds raw sources and staging models only. Staging models are views,
one per source entity: renamed, cast and lightly normalized raw data. They hold
no business rules.

The toolkit adds no intermediate models or marts
([ADR 0039](../../docs/adrs/0039-focus-the-toolkit-on-source-pipelines.md)); a
client adds its own. Staging models for the other loaded raw tables are
[planned work](../../ROADMAP.md#current-focus-raw-data-pipelines-and-their-staging). dbt builds a client's marts in place in the serving schema; tests run in the same `dbt build`,
and a failing test stops the models downstream of it
([ADR 0037](../../docs/adrs/0037-build-marts-in-place-in-the-serving-warehouse.md)).
The `dbt_build` job runs the client project; see [building after loads](#building-after-loads).

| Path | Contents |
| --- | --- |
| `dbt/models/staging/<source>/` | Source YAML (`_<source>__sources.yml`), model YAML and one `stg_<source>__<entity>` view per entity |
| `dbt/tests/` | Singular data tests on staging models |
| `dbt/tests/generic/` | `unique_combination` and `composite_relationship` generic tests |
| `dbt/macros/` | Schema naming, UTC and reporting-date conversion, raw-file attachment, missing raw table checks and output type validation |
| `dbt/macros/<source>/` | Macros only that source's staging uses, such as `macros/veracore/` |
| `dbt/README.md` | How a client project installs the package |
| `src/analytics_transformations/` | Model checks, `analytics-dbt`, `analytics-check-client` and the Dagster definitions |
| `lineage/` | Separately locked environment for the dbt-colibri lineage page |

### Staging models by source

Each source's sources, staging models and singular tests exist only when the
client's `client.yaml` lists the source. Folders under `models/staging/` and
`tests/` use the `client.yaml` source names.

Each folder holds one source's models, and its model YAML
(`_<source>__models.yml`) describes each model and column. `contract.json`
lists every staging model with its columns, their types and `pii` marks, by
source, under `staging.by_source`.

`dbt_project.yml` gates each source folder's sources, models and singular tests
with `'<source>' in env_var('ANALYTICS_ENABLED_SOURCES').split(',')`. A source
whose staging reads every named connection (ADR 0067) is on while any
`<source>.<connection>` is: `',veracore.' in ',' ~ env_var(...)`.
`tests/test_dbt_selection.py` builds the model and source gates from the
staging folders. After adding a folder, rewrite them with
`UPDATE_DBT_GATES=1 uv run pytest tests/test_dbt_selection.py`. The
explicitly named Shopify customer column tests repeat it, because dbt keeps them
enabled otherwise. A client model that reads an optional source uses the same
expression in its `enabled` config.

The product and inventory sources replace each table with what Shopify has
now. Inventory levels also expose snapshot_at, the UTC completion time from
_dlt_loads for the batch that wrote the level. Use it to count sales after a
refresh, not updated_at (Shopify's last change). It is a batch cutoff, not
an exact observation time for each item. If the load record is missing,
the level remains and snapshot_at is null; leave sell-through blank.

Staging leaves out records the source has deleted; raw keeps them. A Roster
attribution or reward is deleted when a delete event names it, and a Gorgias
ticket or customer when a merge event records it merged into another. Sources
whose snapshot of current ids prunes raw (Fairing, Shopify customers and
orders, Klaviyo profiles, BigQuery windowed tables) need nothing here. A Meta
campaign, ad set or ad that Meta no longer lists keeps its row, for the
insights that name it, with its status `DELETED`. A voided VeraCore package
is left out, and a VeraCore warehouse order whose order was canceled in full
is kept and marked `is_canceled`. Until a source's first sweep, nothing is
left out.

Staging keeps source identities, exact decimal money with its currency, UTC
instants and the source fields each staging model declares.

Raw text times become UTC through `utc_timestamp_from_text` in
`macros/time.sql`: text with an offset is that instant, and text without one
is UTC already. It reads no session zone, since staging views run in each
reader's session.

`stg_shopify_orders__orders.order_date` is the calendar date of `ordered_at` in
the reporting time zone. When Shopify has no processing time, it falls back to
the creation time; the warning-level `shopify_orders_order_date_fallback` test
counts those orders. Shopify's report models (sessions, landing pages, costs,
gift cards, store credit, subscriptions and inventory history) keep Shopify's
`day` in `shop_time_zone`. Where that zone differs from the reporting time
zone, the same moment falls on different dates, and the warning-level
`matches_reporting_time_zone` test on each report's `shop_time_zone` says so.
GA4's reports keep the property's `report_date`, and the same test on
`stg_ga4__report_evidence.time_zone` warns for a property in another zone.

Shopify staging casts quantities, positions and indexes to their declared
`bigint` types, so DuckDB and Snowflake resolve the same type. Staging reads
every raw column it selects directly; a raw table that lacks one fails the
build. Loop amounts keep their own currency label.

### Sources with named connections (ADR 0067)

A source marked `meta: {connections: true}`, VeraCore and Extensiv today, loads each named
connection in client.yaml, `<source>.<name>`, into its own dataset,
`raw_<source>_<name>`. Its staging models read the tables through
`union_connections('<source>', '<table>')` (`macros/connections.sql`)
instead of `source()`. The macro selects each enabled connection's table with
its name as a leading `connection` column, then the table's declared columns
by name, so two connections whose loader ordered the columns differently
still line up. A connection that has not created a table yet is left out of
that table. Only when no connection has a table is it not loaded yet:
`dbt_build` and `dbt_check` leave out the models built on it, and a direct dbt
run reads the first connection's table and fails as for any missing source table.
Joins and
keys include `connection`, since each system numbers its records on its own.
The source's declared `schema` names the first enabled connection's dataset,
for dbt's own lookups.

## Settings

Each value is read from the environment. Verify a value in `dbt/profiles.yml`,
`dbt/dbt_project.yml`, the source YAML or `src/` before relying on it.

| Setting | Read by | Meaning |
| --- | --- | --- |
| `ANALYTICS_CLIENT_CONFIG` | `analytics-dbt`, `analytics-check-client`, Dagster definitions | Path of the client's `client.yaml` (default `/etc/analytics/client.yaml`); see `packages/client-config` |
| `ANALYTICS_ENABLED_SOURCES` | Project and source YAML, required | Generated by `analytics-dbt`: the enabled `client.yaml` source names, comma-separated. Never set it yourself |
| `ANALYTICS_REPORTING_TIME_ZONE` | `reporting_time_zone()` in `macros/time.sql` and `order_date`, required | Generated by `analytics-dbt` from `client.yaml` `reporting_time_zone`. Never set it yourself |
| `DBT_PROJECT_DIR` | Dagster dbt jobs and checks, `analytics-check-client` | The client's dbt project, the dbt root project. The runtime image sets `/opt/client/dbt`, which a client image fills |
| `DBT_PROFILES_DIR` | dbt | The toolkit's `dbt/`, which holds the `analytics` profile. The runtime image sets the installed copy |
| `ANALYTICS_TOOLKIT_DBT` | Client `packages.yml` | Path of this dbt package. The runtime image sets the installed copy |
| `DBT_TARGET_PATH`, `DBT_LOG_PATH` | dbt | Artifact and log folders. The runtime image sets them under `/var/lib/analytics/artifacts` |
| `ANALYTICS_DBT_STATE_PATH` | `dbt_build`, `dbt_check` | Optional folder of each namespace's last successful build; see [building after loads](#building-after-loads). Compose sets `/var/lib/analytics/snowflake-dbt-state` on Snowflake and `/var/lib/analytics/artifacts/dbt-state` elsewhere |
| `DBT_NAMESPACE` | Schema macro, required | Prefix for every model schema; see [naming](#layer-dependency-check). `scripts/platform local dbt` defaults it to `local` |
| `DBT_TARGET` | Profile, required | Generated by `analytics-dbt`: `local` (DuckDB files) for the `local` and `ci` environments; otherwise the `client.yaml` `warehouse`, `ducklake`, `motherduck` or `snowflake` ([ADR 0038](../../docs/adrs/0038-serve-each-client-from-ducklake-or-snowflake.md), [ADR 0096](../../docs/adrs/0096-add-motherduck-as-a-serving-warehouse.md)). Never set it yourself |
| `DUCKDB_PATH` | Profile | Working DuckDB file (default `/var/lib/analytics/working/warehouse.duckdb`) |
| `DBT_RAW_ROOT` | Raw-file macros and source YAML | Folder of per-source raw DuckDB files; see [raw files](#raw-files-on-the-local-stack-adr-0029) |
| `DUCKLAKE_CATALOG_HOST`, `DUCKLAKE_CATALOG_PORT`, `DUCKLAKE_CATALOG_DATABASE`, `DUCKLAKE_CATALOG_USER`, `DUCKLAKE_DATA_PATH` | Profile | The `ducklake` target's Postgres catalog and Parquet root (a mounted folder or `s3://bucket/prefix/`). For a bucket, `analytics-dbt` reads the writer file at `DUCKLAKE_S3_SETTINGS_PATH`. dbt attaches the lake as `lake`, with metadata schema `lake`, as the loaders do. They default to empty so dbt can render other targets without them |
| `DUCKLAKE_CATALOG_PASSWORD_PATH` | `analytics-dbt` | Absolute path of the file holding the catalog password. Read only for the `ducklake` target; `analytics-dbt` passes the password to libpq as `PGPASSWORD`, so it never appears in the attach string. Never set `PGPASSWORD` yourself |
| `MOTHERDUCK_DATABASE` | Profile | The `motherduck` target's database, a DuckLake on MotherDuck's storage ([ADR 0096](../../docs/adrs/0096-add-motherduck-as-a-serving-warehouse.md)). It defaults to empty so dbt can render other targets |
| `MOTHERDUCK_TOKEN_PATH` | `analytics-dbt` | Absolute path of the file holding the MotherDuck access token. Read only for the `motherduck` target; `analytics-dbt` passes the token to DuckDB as `MOTHERDUCK_TOKEN`, so it never appears in the profile's path. Never set `MOTHERDUCK_TOKEN` yourself |
| `SNOWFLAKE_ACCOUNT`, `SNOWFLAKE_USER`, `SNOWFLAKE_PRIVATE_KEY_PATH`, `SNOWFLAKE_ROLE`, `SNOWFLAKE_DATABASE`, `SNOWFLAKE_WAREHOUSE`, `SNOWFLAKE_SCHEMA` | Profile | Snowflake connection for the `snowflake` target. They default to empty so dbt can render other targets without credentials |
| `SNOWFLAKE_DBT_THREADS` | Profile | Positive integer. Default: `8` |
| `SNOWFLAKE_DBT_WAREHOUSE` | Profile | Warehouse for dbt. Defaults to `SNOWFLAKE_WAREHOUSE`. The same role needs usage on both |
| `SNOWFLAKE_DBT_TIME_ZONE` | Profile | IANA time zone for dbt sessions. Default: `UTC` |
| `SNOWFLAKE_DBT_STATIC_PARSE` | Build job | Set to `1` only for a [project with a stable parse](#building-after-loads). Off by default |
| `DBT_STATEMENT_TIMEOUT_SECONDS` | Profile | Snowflake statement timeout (default `0`, no limit) |
| `ANALYTICS_ENVIRONMENT` | `analytics-dbt`, `dbt_docs` job, required | `local`, `ci`, `development` or `production`. Selects the dbt target with `client.yaml`, and the namespace the docs site documents |

The other targets use one thread. The session time zone changes what
`current_date` and timestamp casts mean in dbt. It does not change the
client's reporting day or a view reader's session.

Mounted files: `client.yaml` at `ANALYTICS_CLIENT_CONFIG`, the client's dbt
project at `DBT_PROJECT_DIR`, and on the local stack the raw files under
`DBT_RAW_ROOT`.

### `analytics-dbt`

dbt cannot read `client.yaml`, so every command in this package that runs dbt
goes through `analytics-dbt`: the Dagster jobs and checks, the tests, the
package check and `scripts/platform local dbt`. It is a drop-in for `dbt`. It
loads `client.yaml`, then runs dbt with every argument unchanged and two
generated variables, `ANALYTICS_ENABLED_SOURCES` and
`ANALYTICS_REPORTING_TIME_ZONE`. The exit code is dbt's.

It refuses to run, with exit code 2, when `client.yaml` is invalid or when the
caller already set either generated variable: change `client.yaml` instead.
Plain `dbt` fails because the project reads both variables with no default.
`python -m analytics_transformations.client_dbt COMMAND...` runs another
command that renders the project, such as `sqlfluff`, the same way.

### Raw files on the local stack (ADR 0029)

Each loader writes its own raw DuckDB file under the ingestion state volume.
The local Compose stack mounts that volume read-only at
`/var/lib/analytics/ingestion` on the transformations service and its run
containers, and sets `DBT_RAW_ROOT` to it. CI leaves both out.

With `DBT_RAW_ROOT` set on the `local` target, a source reads its loader's
file as its own database, named for the raw dataset, and an `on-run-start`
hook (`macros/raw_files.sql`) attaches each existing file read-only. One rule
names the file from the database:

| Source | Database | File under `DBT_RAW_ROOT` |
| --- | --- | --- |
| `<source>`, such as `shopify_orders` | `raw_<source>` | `<source>/local/<source>.duckdb` |
| `veracore.<name>` | `raw_veracore_<name>` | `veracore_<name>/local/veracore_<name>.duckdb`, for each enabled connection; a missing file leaves that connection out |

Every source follows the first row; `tests/test_dbt_selection.py` holds each
staging folder's source to it. dbt renders a source's `database` without the
project's macros, so each source states the local expression itself. A client
project's own source follows the same rule: one that reads database
`raw_<name>` on the local stack reads `<name>/local/<name>.duckdb`, and one
that reads any other database there fails the run.

File names differ from the raw schema names on purpose: a DuckDB file's
catalog takes the file's name, and a catalog named like its schema makes the
loader's unqualified schema references ambiguous.

A missing file is never created. A run whose selection reads that source,
directly or through upstream models, fails before any model runs with
`Raw file for source <name> is missing: <path>`; other selections still run.
Commands without hooks, such as `dbt show`, do not attach the files. Staging
views in `warehouse.duckdb` name the attached databases, so read them through
dbt or attach the same files.

The loaders lowercase their schemas on DuckDB and DuckLake, so the sources do
too on those targets. The Shopify orders loader creates every declared order
child table, empty if no loaded order has rows for it, so a short live window
without refund duties still has the table.
Without `DBT_RAW_ROOT`, and on Snowflake targets, sources read the target
database.

See [dbt transformations](../../docs/adrs/0013-transform-data-with-dbt-core.md)
and [local/shared scope](../../docs/adrs/0028-develop-locally-before-shared-snowflake-release.md).

## Model checks

`analytics_transformations.manifest_checks` runs every parsed-manifest check as
one gate and reports every problem at once: layer and naming rules, model
declarations, documentation, column declarations, PII and
[writes as SQL renders](#writes-as-sql-renders). The checks govern the
root project and the `analytics_toolkit` package, so a client project gets the
same rules as the toolkit; the last also governs every other installed package. The package check runs them on the manifest of the
check client, `tests/client.yaml`, and on one parsed with
`tests/client-all-sources.yaml`, which enables every source, so every toolkit
model stays checked. `tests/test_client_files.py` builds that file from the
sample block of each source declaration in client-config.

```sh
DBT_NAMESPACE=check python -m analytics_transformations.manifest_checks dbt/target/manifest.json
```

### Contract

`staging` in the repository's `contract.json`
([ADR 0042](../../docs/adrs/0042-ship-a-contract-with-each-release.md)) lists every staging model with its
columns, their types and their `pii` marks, `true` or `false` as reviewed in the
model YAML. A contract from an older release has no `pii`: its marks are unknown,
not `false`. `tests/test_contract.py` keeps it equal to the model declarations. Every
staging column must declare a type and a `pii` mark. After a deliberate change, review the diff
and regenerate:

```sh
UPDATE_CONTRACT=1 uv run pytest tests/test_contract.py
```

### Model declarations

`analytics_transformations.model_declarations` requires every model, in every
layer, to declare `config.meta.owner`, `grain`, and either a `key` or a
`no_unique_key_reason`. Key columns need blocking `not_null` tests. A one-column
key needs a blocking `unique` test; a composite key needs a blocking
`unique_combination` test over exactly the key columns.

Every data test uses native dbt severity: `error` fails the build and `warn`
does not. The project sets `error` as the default. A severity other than `error`
or `warn` fails the check. A test counts as blocking only when it also fails as
dbt's defaults say: one that sets `where`, `fail_calc` or `error_if` to anything
else, or `limit` to 0, could pass whatever its model holds, so it covers no key
or correctness declaration, and the check names the setting.

It also requires a description on every model, source and source table, and one
`meta.schema_description` per model schema, set beside `+schema` in
`dbt_project.yml`.

### Column declarations

`analytics_transformations.column_declarations` requires every model output
column to be declared with a description. Column names can start with a
lowercase letter or an underscore, as in `_loaded_at`. The remaining characters
can be lowercase letters, digits or underscores, up to 255 characters in all.

Types are optional except where
correctness depends on them: names ending in `_amount`, `_count` or `_quantity`,
and columns with `currency` or `temporal` metadata. Amounts need exact decimals,
counts need integers and quantities need a numeric type. A weighted count
measures shares rather than whole units. For example, if three visits share
credit for one sale, declare `attributed_sale_count` as `decimal(18,6)` with
`config.meta.weighting: Share of each sale credited to this visit`. Describe
the weighting in words. Only an exact decimal with a fractional scale can
carry this declaration.

Models under `models/marts/` must declare every type, expose each amount's
currency in a local column, give every date and timestamp temporal meaning, and
declare identity meaning for `id` and `*_id` columns. Source identities are
source-qualified, such as `shopify_order_id`.

```yaml
- name: shopify_order_id
  data_type: varchar
  config:
    meta:
      identity: {kind: source, source: shopify}
- name: total_shop_amount
  data_type: decimal(38, 9)
  config:
    meta:
      currency: {column: shop_currency_code}
- name: ordered_at
  data_type: timestamp
  config:
    meta:
      temporal: {kind: instant, timezone: UTC}
- name: order_date
  data_type: date
  config:
    meta:
      temporal: {kind: derived_date, instant: ordered_at, timezone: "{{ env_var('ANALYTICS_REPORTING_TIME_ZONE') }}"}
```

The currency field must name a declared text column. Staging and intermediate
amounts may instead name a parent model, join keys, currency column and blocking
correctness test, as in
`currency: {model: stg_shopify_orders__orders, join: {shop_id: shop_id, order_id: order_id}, column: shop_currency_code, test: shopify_orders_currencies_match}`.
The test must depend on both models. Source calendar dates use
`temporal: {kind: source_date}`. Derived dates name a declared instant and a
valid zone; an optional `temporal.test` names a blocking test that checks the
conversion.

An instant is stored in UTC. A local clock reading, such as the start of
a shop's opening hours on a given date, is different: the clock can show
the same time twice when daylight saving ends. For a timestamp without a
time zone, use `temporal: {kind: local_datetime, timezone: Europe/Paris}`
with the clock's IANA zone. Don't use a local reading as the instant of a
derived date.

`validate_model_outputs` (`macros/validate_model_outputs.sql`) compares each
built model's actual columns with its declarations, and compares declared types,
including decimal precision and scale. The package tests run it after each
fixture build.

### Raw columns

Ingestion declares each raw column, once ([ADR 0107](../../docs/adrs/0107-declare-each-raw-column-once.md)).
`src/analytics_transformations/raw_columns.json` holds each one's name and type,
built from ingestion's [raw schema snapshots](../ingestion/README.md#raw-schema-snapshots)
by `python3 scripts/raw_columns.py --write`, and the shared check fails when it
is out of date. A toolkit source's YAML names its tables and says what they
hold, not their columns. A source marked `connections: true` also lists its
column names, which `union_connections()` selects. The model checks fail on a
table ingestion does not write and on a list that differs from it.

`dbt_check` and `analytics-check-client` create empty raw tables from the file,
so a staging model that reads a column ingestion does not write fails there.

### PII declarations

Every declared model, seed and snapshot column, and every column of a client's
own source, needs a boolean `config.meta.pii`, including disabled definitions.
There is no default. The toolkit's raw columns carry none, because its source
YAML does not list them; the staging column that exposes one carries it.

```yaml
- name: email_address
  config:
    meta: {pii: true}
- name: customer_count
  config:
    meta: {pii: false}
```

A client's own sources, such as its Google Sheets tables, declare every column
its models read, each with a type and a `pii` decision, and the client reviews
them in its own repository. See
[the platform policy](../../engineering-standards.md#personal-data-classification-and-exposure).

### Layer dependency check

`analytics_transformations.layer_dependencies` fails on any violation of
ADR 0022's direction:

| Resource | Must live in | May read |
| --- | --- | --- |
| `stg_<source>__<entity>` model | `models/staging/` | Its own source, seeds, snapshots, package models, and staging models of the same source |
| `int_<entity>__<purpose>` model | `models/intermediate/` | Seeds, snapshots, staging and intermediate models |
| `fct_<entity>` or `dim_<entity>` model | `models/marts/` | Seeds, snapshots, staging, intermediate, and mart models |

A model's folder and name prefix must name the same layer, and a model outside
the three layer folders fails. Other resources may read anything. The root project's resources and the `analytics_toolkit`
package's are checked; models from other installed dbt packages count as
staging inputs, like sources. Seeds and snapshots are already clean, typed
tables, so every layer reads them
([ADR 0062](../../docs/adrs/0062-read-seeds-and-snapshots-from-every-layer.md)).
There are no per-model exceptions.

Descriptive naming rules are review guidance. The checker keeps folder and
prefix agreement and the staging source segment it needs for layer checks.

Persisted identifiers have a portable 255-character limit and cannot collide
case-insensitively within a schema. Models use `<namespace>_staging`,
`<namespace>_intermediate` and `<namespace>_marts`; seeds, snapshots and stored
test failures use `_seeds`, `_snapshots` and `_test_failures`. The schema macro
rejects any other custom schema and requires a lowercase snake_case namespace of
at most 90 characters; the check also catches a client model whose project
bypasses that macro. Raw schemas belong to ingestion.

Model SQL reaches relations through `ref()` and `source()`.
`analytics_transformations.compiled_reads` checks that on the manifest a build
writes, where each model's SQL is compiled, so Jinja and macros have rendered:
sqlglot uses the adapter's dialect for syntax such as Snowflake's
`to_char(current_date, 'YYYY-MM-DD')`. Every table the SQL reads must be a
relation in the model's `depends_on`, the model's own (`{{ this }}`), or a CTE
of the statement. What an ephemeral dependency reads counts too, since dbt
inlines it, and so does a dependency's relation in the kept build a narrowed
`dbt_check` defers to. A connection source counts in each
`raw_<source>_<connection>` schema `union_connections()` reads. A file, a
Snowflake stage or a function call fails, except a row-generating table
function: `unnest`, `flatten` (also inside `table(...)`), `range`,
`generate_series`, `split_to_table` or `generator`. SQL sqlglot cannot parse
fails too. The test builds, `dbt_check` and `analytics-check-client` run it
after their builds. It guards dependencies; it is not a security boundary.

The fixture projects in `tests/fixtures/layer_dependencies/` show permitted and
rejected graphs.

### Writes as SQL renders

dbt renders Jinja with the warehouse's write login, so a macro that runs SQL of
its own can change any table, even in a check whose models build in a scratch
namespace. `analytics_transformations.rendered_writes` reads the parsed manifest,
before dbt runs anything, and follows every macro a model, test, unit test or
snapshot can reach, in any package or adapter. It refuses one that reaches:

- `run_query()` or `{% call statement() %}` with SQL that isn't sure to be one
  statement opening with `select`, `with`, `show` or `describe`. A macro that
  runs SQL it is handed, such as `dbt_utils.get_single_value`, is refused; one that
  writes its own `select`, such as `dbt_utils.get_column_values`, passes;
- an `adapter` method outside a short list that only reads;
- a macro found by a name worked out as it renders, such as `context[name]`.

It also refuses the `external` materialization, which writes a file anywhere, and
an added package's own hooks, custom materializations and Python models. A client
project's own hooks, custom materializations and Python models may write, since its files say so
where it declares them, but may not reach an added package's writing macro
through one of the project's macros. It follows macros by name and reads their
source, so it guards against a mistake or a macro nobody read closely; it is not
a security boundary against a package written to deceive it.

## Client projects

Each client's dbt project is the dbt root project and installs this project as
the `analytics_toolkit` dbt package from `ANALYTICS_TOOLKIT_DBT`; see
[`dbt/README.md`](dbt/README.md) and the working example in
[`examples/sample-client/`](../../examples/sample-client/). The toolkit owns
`profiles.yml` and its targets; the image provides them through
`DBT_PROFILES_DIR`, so a client project names the `analytics` profile and has
no `profiles.yml`.

Verified behavior of the installed package:

- dbt runs the package's `on-run-start` hook, `attach_raw_files()`; the run
  log names it `analytics_toolkit.on-run-start.0`.
- Package macros resolve inside the package; client SQL calls them with the
  `analytics_toolkit.` prefix.
- dbt applies the package's `generate_schema_name` to package models only.
  The client's one-line shim in `macros/generate_schema_name.sql` applies the
  same `<DBT_NAMESPACE>_<layer>` rule to client models.

A client's own sources, such as its Google Sheets tables, follow the column
and PII rules of [column declarations](#column-declarations) and
[PII declarations](#pii-declarations): every column needs a `pii` decision,
because ingestion declares only the toolkit's.

### `analytics-check-client`

A client repository runs `analytics-check-client` inside its transformations
image. It needs no network or warehouse: it runs dbt in the `ci` environment,
so it builds local DuckDB files whatever `ANALYTICS_ENVIRONMENT` is. It reads the
client project at `DBT_PROJECT_DIR`, `client.yaml` at
`ANALYTICS_CLIENT_CONFIG` and the toolkit at `ANALYTICS_TOOLKIT_DBT`, then
runs, in order:

1. Load `client.yaml`.
2. `dbt deps`.
3. `dbt parse` and the [model checks](#model-checks).
4. `dbt build` on a disposable local DuckDB target. Before the build it creates
   each enabled source's raw tables, empty and typed from the parsed source
   declarations, in the raw files `attach_raw_files()` reads under
   `DBT_RAW_ROOT`; a source with named connections gets them once for each
   enabled connection. Every data test and the client's dbt unit tests run.

It works in a temporary copy of the project, so the client's files and
`DBT_TARGET_PATH` stay untouched. It stops at the first failed step, names the
step, and exits nonzero.

These are the checks `dbt_check` runs on a draft, so a model a tool such as
Dipper published after its check passes this one too. It doesn't lint the
client's SQL: style is the client's own, and SQLFluff checks only the
toolkit's models.

## Tests

The ordinary suite is offline and uses DuckDB. `tests/model_build.py` builds a
project in a disposable DuckDB file through the same gates: `dbt parse`, the
model checks, `dbt build` with every data and unit test, and
`validate_model_outputs`. A staging test module declares a `Staging`: its
sources, the namespace their schemas take, and the SQL of their raw tables.
`Staging.build` writes those tables to that file, enables the sources in a
`client.yaml` beside it and runs the same gates; `rows` reads the built
models back. Staging is tested this way, on real raw shapes; dbt unit tests
are for mart logic (ADR 0026).
`tests/fixtures/sample/` is a small project that exercises those gates,
including a mart.

Tests choose their sources with a `client.yaml` (`tests/client_files.py`); dbt
runs in the test process through the same environment `analytics-dbt` derives.
`tests/project_build.py` builds the real project once per test session over one
synthetic dataset, with a client that enables Shopify orders and customers.
`tests/test_check_client.py` runs `analytics-check-client` on a copy of
`examples/sample-client`. Tests read that build, or edit
a copy and run only the check that guards the change. A test that executes real
dbt project nodes declares them with `pytest.mark.dbt`, and the check skips tests
a change cannot affect
([ADR 0026](../../docs/adrs/0026-scale-dbt-checks-with-the-change.md)).

## Shopify customer access

`stg_shopify_customers__customers` has no Shopify order count, spend or
statistics; order metrics come from orders. A customer deleted in Shopify is
removed from raw by the next load that lists `customer_ids`
([source page](../ingestion/docs/sources/shopify-customers.md)). Orders do the
same through `order_ids` ([source page](../ingestion/docs/sources/shopify-orders.md)).
`stg_shopify_customers__field_access` holds each field group's access in the
latest load, which distinguishes a real null from `access_denied`,
`unsupported` or `excluded`.

## Building after loads

The `dbt_build` job runs `dbt build` through `analytics-dbt` on the client's
project at `DBT_PROJECT_DIR`. One run builds the toolkit staging models the
client's sources enable, the client's own models, and their tests, in the
namespace `ANALYTICS_ENVIRONMENT` names, the one the docs site documents. A
failing test stops the models downstream of it, which keep their previous
version ([ADR 0037](../../docs/adrs/0037-build-marts-in-place-in-the-serving-warehouse.md)).
The run fails when dbt does, so the Slack run failure alert, when on, reports
it. Its failure reason starts with dbt's error, then names every model and test
that errored or failed, then gives each one's own message.

A source turned on before its first load has no raw tables yet. Before it
builds, the job runs the `analytics_missing_raw_tables` macro, which checks
each raw table the toolkit's staging reads. It leaves out the toolkit models
built on a missing table (`--exclude 'source:<source>.<table>+,package:analytics_toolkit'`)
and logs one warning that names them. The step's `skipped_raw_tables` and
`skipped_models` output metadata list them, empty when nothing is missing. A
raw table that dlt never created because its resource had no rows is left out
the same way. Only toolkit models are left out: a client's own model built on
a skipped one, or a client's own source that is missing, still fails the
build, so a successful build still means every client model was built.

A run normally parses the project once: its dbt commands share one artifacts folder,
and dbt's partial parsing reuses the first command's parse
([ADR 0079](../../docs/adrs/0079-build-only-what-changed-since-the-last-build.md)).
That first parse uses `dbt build`'s flags, since dbt does not reparse for
another command and a model's configuration can read `flags.WHICH`.
When `ANALYTICS_DBT_STATE_PATH` names a folder, which Compose sets, a
successful build keeps its manifest there, under the namespace's name, with
the settings that rendered it and a digest of the profile, of the `DBT_`
variables that set dbt flags, save those naming a run's folders, of the
`dbt_project.yml` and
`vars.yml` of the project, the toolkit and each package, whose `vars` dbt does
not compare, and of each variable their files or the profile name in an
`env_var` call and
its value; a project with a call whose name is not a whole literal, or where a
file outside the toolkit reads `DBT_NAMESPACE`, is never narrowed. The kept manifest is the one parsed before the build, with no
compiled SQL. A build that left out a relation it neither skipped for unloaded
raw tables nor left in place, as a dbt setting can make it, keeps none. A build forgets it before
it writes, so a failed build keeps none. A later build without a `ref` on DuckDB or
DuckLake compares the project with it (`state:modified+`) and leaves in place
each toolkit view that is in the warehouse, that build built, and that neither
changed nor reads a node that changed. Such a view still shows the rows loaded since,
since DuckDB reads its tables when it is read. Its tests still run when those
tables change. A view that unions a source's connections, directly or through
a macro that calls `union_connections`, is always re-created, as is a view
whose unit test must run, a client's own view, a toolkit view with a hook besides the
toolkit's own (marked `{# toolkit hook #}`), a view whose `ref` or `source`
now resolves to another node or whose tags changed, every view after a change of any macro, every view of a project that names a
default selector, has a versioned model with an enforced contract or an
`on-run-end` hook of its own, every
view of a run whose environment or project flags make a warning fail or
filter resource types, and
every view on a manual or first daily Snowflake build, on a build of a `ref`, after a
change of settings, of `dbt_project.yml`, of a variable the project reads or
of dbt's version, and when no build
is kept. The step's `kept_views` output metadata
counts the views left in place.

A build the `dbt_build_after_loads` sensor starts also leaves tables in place
([ADR 0086](../../docs/adrs/0086-build-only-the-tables-a-load-affects.md)).
On DuckDB, DuckLake and MotherDuck the `analytics_missing_raw_tables`
operation reads, for each dbt source, the
last load and the number of loads that dlt recorded in the `_dlt_loads` table
of each raw dataset the source reads, and how many rows the source's raw
tables hold, since a load may delete rows after dlt records it. A successful
build keeps them with the day in the reporting time zone. The next build the sensor starts leaves
in place each table or incremental model that is in the warehouse, that the
kept build built, and whose every upstream source has the same loads as
then. So a load rebuilds the tables downstream of its raw dataset, through
any number of views and tables, and no others. A table is built every time
when a source upstream of it has a dataset with no `_dlt_loads`, or when it
or a node upstream of it queries the warehouse as its SQL renders
(its SQL names `run_query`, `statement`, `execute` or `adapter`), unions a
source's connections, has a hook besides the toolkit's own, has a
materialization that is not dbt's, reads another node than before, or is a
seed over 1 MiB. A model whose unit test is new or changed is built so the
test runs. When a later automatic build that day can reuse a toolkit view,
an unchanged unit test alone does not force it to rebuild unless its inputs
changed. Otherwise a test of one view could cause unrelated data scans.

On Snowflake the operation reads **each table's own change mark** instead
([ADR 0117](../../docs/adrs/0117-compare-snowflake-build-inputs-by-table.md)).
It compares the table's creation time, last DDL and Snowflake's data change
token. Changing a row in place counts. Writing the same rows again may
count too. Only ordinary tables with unquoted names in the target database
can supply a mark. A missing mark or a missing output selects that branch.
A view stays only if its upstream inputs are unchanged: Snowflake can fix the
columns of a `select *` view when it creates it. A seed stays when unchanged;
for a client CSV over 1 MiB the job compares its contents, not just its path.

A snapshot, a model that queries the warehouse while rendering (including
`is_incremental()`), and a model with its own hooks normally run on every
build, along with their dependents. To allow reuse on Snowflake after
reviewing **one model or snapshot**, set this on it:

```sql
{{ config(meta={"analytics_inputs_only": true}) }}
```

This promises that any extra reads are of the model's own target or inputs
declared with `source()` or `ref()`. Hooks may only maintain that target, and
may be skipped until a declared input changes or the next daily build. Do
not set this on a model that writes an audit row on every run or reads an
undeclared table. Review it again when the model or its macros change.

**Optional: a project with a stable parse.** Set
`SNOWFLAKE_DBT_STATIC_PARSE=1` only when the project, including dependencies,
resolves the same graph and configuration from the same files and settings.
Don't enable it if a file outside the project and its installed packages,
a clock, an indirectly read environment variable or a per-run flag affects
a dependency, rendered configuration or hook. This includes concatenating
`invocation_id` into a hook at parse time or reading dbt's internal
`config_call_dict` fields. The job compares the graph, configuration and
test arguments before and after loading the JSON. If they differ (for
example, a YAML date becomes text), the graph can still guide selection but
dbt parses again before executing SQL. A matching project may finish a
quiet automatic build after checking live marks and outputs, without
starting dbt. A missing input, named connections, functions, custom run
hooks or previously skipped models require the ordinary pre-build checks.

When an input changes, a complete inventory lets the job go straight to
`dbt build`. On the private Snowflake state volume, dbt can use the
uncompiled graph from a successful build that day. Project and package file
digests, namespace, settings and dbt versions must match. These comparisons
replace reparsing to detect edits. SQL still compiles for this invocation.
Unit tests with inline dictionary rows, like the built-in Shopify orders
tests, can use that graph. File fixtures, SQL or CSV fixtures, seeds in
packages or a seed that needs loading require a fresh parse.
Never share the state volume with another service:
the graph contains executable SQL and macros. Do not copy shared artifacts
into it.

On the same reporting day, automatic builds run data tests of rebuilt models
and tests downstream of any changed or unknown load mark, even through views
left in place. A test comparing two sources runs when either changes. New and
changed tests, tests with no declared inputs and tests that query the warehouse
as they render (including through a helper macro) also run ([ADR 0093](../../docs/adrs/0093-check-only-affected-data-after-loads.md)).
Declare dependencies with `source()` and `ref()`: a test's direct SQL reads
or dependence on the clock may not show up in the graph.

The first build each day runs every applicable model, snapshot and test.
With a stable parse on Snowflake it can leave the CSV seeds in place when
all their tables are present, all files match and no seed needs work (such
as a custom hook). A build started by hand or by Dipper, a build of a
`ref`, and the build after a history trim reload seeds too. The project's default selector
and exclusions for unloaded sources still apply. Start `dbt_build` by hand to rebuild and check all
tables. A table that reads raw data without `source()`, or whose rows depend on the
time, is rebuilt only then or when its definition changes. The step's
`kept_tables` output metadata counts the tables left in place.

The `dbt_build_after_loads` sensor starts that job when loads change raw data
([ADR 0044](../../docs/adrs/0044-build-a-clients-dbt-project-after-its-loads.md)).
Every minute it looks for successful runs in the `ingestion` code location.
Named load jobs carry `analytics/loads-raw: "true"`
([ADR 0101](../../docs/adrs/0101-keep-a-role-tag-and-a-raw-data-tag-on-every-load.md)). Dagster's implicit asset
job also counts there because it only materializes raw data, including
when someone starts a backfill from the asset. Diagnostics and maintenance
jobs do not trigger builds. This includes `source_drop` and
`source_table_drop`: deleting data is not a load.

If any loads succeeded since its last look, the sensor asks for one build.
Overlapping scheduled loads can share it. Suppose orders finish while refunds
are still loading. The sensor remembers that orders succeeded and checks
again a minute later. When refunds finish, one build reads both. If refunds
fail, orders still get their build. Starting a third load after orders finish
does not extend the wait.

The sensor allows up to five minutes from the first success, reserving 70
seconds for the next check. It never sleeps or holds a run slot. The actual
start still depends on Dagster's checks and queue. It waits only for scheduled
raw loads that were running at that first success and had started less than
five minutes earlier. This keeps one slow load from delaying later groups.
A run missing its schedule or timing information, a load started or retried
by hand and a history load do not cause a wait. Automatic retries of a
schedule can still join the group. A manual build starts as before.

While a build is waiting to start, newer loads ask for no other: that build
reads them. On its first tick the sensor only notes the time, so loads from
before it started ask for no build. Each build's `analytics/after-loads`
tag names the jobs that led to it.

A history load, a backfill whose runs each load a few days, asks for one build
when it ends, not one per run ([ADR 0064](../../docs/adrs/0064-retry-ducklake-commits-and-build-once-per-history-load.md)).
While its backfill is requested, canceling or failing, its successful runs ask
for none. When it ends, however it ended, and any of its loads succeeded, the
sensor asks for one build, keyed by the backfill and when it ended. The sensor
looks for ended backfills created in the last 30 days; one that ran longer asks
for no closing build. In that case review any incremental models separately.
Other loads build as
before while a history load runs. Each tick reads the history loads before the
runs, and its cursor stops at the first read: a history load that ends between
the two reads asks for its build on the next tick.

**Older rows and incremental models.** A model that reads only recent days can miss
older rows even after a successful build. Set `dbt.full_refresh_after_history: true`
in `client.yaml` to request one full refresh when the sensor sees a completed history
load with successful raw runs, or a successful late retry of that load
([ADR 0120](../../docs/adrs/0120-refresh-incremental-models-once-after-loading-history.md)).
This is off by default. It neither starts the sensor nor applies retroactively.
Only another full refresh waiting to start can cover that request, and not a
re-execution, a build of a `ref` or any other run the job would refuse. An ordinary
load on the same tick shares it. The sensor goes by when a load succeeded, so
editing the tags of an old run never requests a build or a refresh.

Only `COMPLETED_SUCCESS` qualifies, including for late runs. Canceled, failed,
legacy or unknown history loads and those outside the 30-day lookup still
follow ordinary build rules. Recording copied history does not request a build.

Before enabling it, review the cost and every enabled model, even ones a
selector omits. For a standard incremental archive, set `full_refresh: false`.
For every other incremental or custom model, first verify all rows can be
recreated and set `meta: {history_rebuildable: true}` in its dbt config.
Do not mark a whole project. A model needs that review even with
`full_refresh: false` if the project or a package overrides its materialization,
including the standard `table`, `view` and `incremental`, or, for an incremental
model, `should_full_refresh`.
Check hooks, macros and the model SQL too: the flag alone cannot make them
safe. If uncertain leave this setting off. The job checks the parsed manifest
before building and refuses a missing declaration. It sets `DBT_FULL_REFRESH=true` only
for that run. No dbt job inherits that variable or `DBT_ENGINE_FULL_REFRESH`,
which dbt reads first, from the host. Each model's own dbt override wins. The refresh uses dbt's
normal selection rules: when missing sources require an explicit `--exclude`,
dbt ignores the project's default selector. The refresh skips no work based
on a previous build. A later build or draft check can reuse a completed refresh
under the usual rules, unless the project reads the refresh flag itself.
The Jinja `context` and dbt's `builtins` expose both `flags` and
`invocation_args_dict`. Reading either object counts as a possible flag
read, except for direct uses of `builtins.ref`, `source` or `config`.
Strings and raw blocks can become hooks, so even a mention of a flag
object there can rule out reuse. Don't construct flag names from fragments
or external values: the comparison can only see names in project files.

A failed or canceled refresh never escalates an ordinary, manual or pinned
build. Check which models and inputs succeeded; even a successful model can
read stale inputs with `on_error: continue`. Correct the problem and verify
older totals. Only a new qualifying history event can request a fresh rebuild.
Turning off the setting downgrades a waiting request to an ordinary build.

On DuckLake, the `ducklake` profile has dbt retry a commit that lost the race
for the next snapshot up to 100 times, starting at 100 ms and waiting 1.05
times longer each time, about 4.4 minutes in all. The loaders use the same
values, in `analytics_ingestion.kit.runtime`.

`dbt.build_after_loads: true` in `client.yaml` starts the sensor running;
without it the sensor ships stopped, and `dbt_build` runs only when started by
hand or when the sensor is turned on in Dagster. A successful load still
counts even if the source had nothing new to send.

### What a build did to each model

A successful run does not mean every model was built, so each run says what it
did in one JSON metadata entry, `model_results`
([ADR 0122](../../docs/adrs/0122-report-what-each-build-did-to-each-model.md)).
It is on the step's output when the build passes and on its failure when it
doesn't. `contract.json` publishes its format and codes under
`dbt_jobs.model_results`.

| Field | Says |
| --- | --- |
| `scope` | why the run built what it did: `changed_inputs`, `first_of_day`, `manual`, `commit`, `history_refresh`, `nothing_to_compare`, or `not_started` when it failed before dbt ran a model |
| `read_at` | when it began to read what had changed |
| `complete` | false when dbt stopped before it reported every model |
| `models` | each model, seed and snapshot dbt ran: `built`, `failed` or `skipped` after a failure, its `started_at`, `ended_at` and `seconds`, and `why` |
| `unchanged` | the ones left in place because nothing changed; a model that waits for its rule isn't among them |
| `not_loaded` | toolkit staging left out, since its raw tables have never loaded |
| `last_built` | when each stored model this run didn't build last was |
| `tests` | counts only: a test is not a build |
| `loads` | the loads its models name, with run, job and end |
| `refresh` | each model with a [refresh rule](#refresh-rules): the `rule` it went by, its `state`, `why`, what it is `waiting_for`, when it last read (`read_at`), when each source it read had last loaded by then (`loaded`), whether it is `still_due` after this build, and any `problem` to fix |

A model's `loads` are places in the entry's `loads`: the ones whose data it was
the first to read. A load is named only when it succeeded, started after the
model's last successful build had read its inputs, and ended before this build
began to. `loads_known` says whether those are all of them. It is false when
another load overlapped either read, failed after it may have written, or can't
be told, as for a client's own data that Dagster doesn't load. Two that ran
close together are not evidence.

A missing time or duration is null, never zero. The entry never holds SQL, rows
or dbt's messages. A run that is killed reports nothing, and one whose entry
can't be made ends as it would have, with a warning in its log. Runs before
this version have no entry.

The history is the instance's own: it lasts as long as Dagster keeps the run,
and later builds don't change it. When each model was last built, and from
which inputs, is in `models.json` beside the kept build in
`ANALYTICS_DBT_STATE_PATH`. A failed build doesn't clear it, and one that is
killed clears only the models it may have changed. Without that folder, or after
deleting it, `last_built` and the loads start again as unknown.

### Refresh rules

By default a model builds after any load it reads. `dbt.model_refresh` in
`client.yaml` lets a stored model wait instead
([ADR 0123](../../docs/adrs/0123-let-a-model-wait-for-the-loads-it-names.md)):

```yaml
dbt:
  build_after_loads: true
  model_refresh:
    fct_attribution:
      after: [touchpoints_load]  # each scheduled refresh; several: all, for one date
      max_age_hours: 30          # how old its data may get; starts nothing
    fct_plan:
      at: "06:00"                # in the reporting time zone
      weekdays: [1, 2, 3, 4, 5]
    fct_events:                  # incremental
      after: [touchpoints_load]
      reread_days: 4             # how many days of changed rows its SQL reads again
```

A rule changes when a model builds, never what it reads: once due, it reads
everything loaded by then. Only a load's scheduled refresh counts, not an audit,
a repair, a history load or a new run started by hand. Running a failed refresh
again does. `after` and `at` need `build_after_loads: true`.

An incremental model that reads a waiting one gets its rows late too. Give it a
rule of its own with `reread_days`, or the rule upstream isn't applied
(`incremental_downstream`).

Builds after loads, those the `dbt_build_at_…` schedules start and those that
publish a change leave a model waiting. An untagged build you start, one of a
commit and an opted-in full refresh after history build it too. So does a change
to its SQL or to anything it reads from, once published. The tests that read a waiting model wait with it. A model stays due until
its build and all its tests pass. Running an automatic build again in Dagster is
an automatic build: to build a waiting model, start a new one.

To turn a rule on, restart or reload the code locations after changing
`client.yaml`. Saving it builds nothing. The next `dbt_build` report lists the
rule under `refresh`:

| `state` | Means |
| --- | --- |
| `builds` | this build built it, or tried to |
| `waiting` | nothing has made it due since `read_at` |
| `stopped` | building it could leave rows out; `problem` says what to do |
| `not_applied` | the rule can't be kept, so the model builds after any load |
| `follows_loads` | the entry only limits its age, so the model builds after any load |

**Recover a stopped model.** Rows waited longer to reach it than its SQL reads
again, as after a long outage. A build may take four hours, so a wait counts as
too long from four hours before `reread_days` is up. If every row can be recreated from raw data, set
`meta: {history_rebuildable: true}` on it: the next build rebuilds it whole. If
its SQL reads further back than `reread_days` says, correct the number.
A model that reads a stopped one is built again once that one is.

**Go back to Automatic** by removing the entry. The next build builds what
waited, except an incremental model that waited too long: that one stays stopped
until it is recovered as above. Do this, and let one build pass, before going back to an earlier toolkit
version: it refuses the setting and doesn't know what waited.

**Keep these rules safe** by keeping `ANALYTICS_DBT_STATE_PATH`. What each model
last read is in `refresh.json` there. After losing it, each table with a rule is
built once, and an incremental model with a rule stops unless it can be rebuilt whole.

### Where a run reads the project

`dbt_build` reads the client's project from the image, at `DBT_PROJECT_DIR`,
unless `ANALYTICS_CLIENT_REPO` names a git repository the container can read.
Then it writes the project folder (`ANALYTICS_CLIENT_DBT_FOLDER`, default
`transform`) as of the commit `HEAD` names when the run starts to a scratch folder,
runs `dbt deps` there, and builds that. Uncommitted changes are never read, a
symbolic link or submodule in the folder is refused, and the run's log names
the commit it built. The commit is read with Dulwich, so the image needs no git
program ([ADR 0045](../../docs/adrs/0045-let-dbt-jobs-read-the-client-project-from-its-repository.md)). See [the client repository](../../deploy/compose/README.md#the-client-repository-for-dbt-runs)
for the local mount.

`dbt_build` carries the `analytics/startable` tag, so a person or a tool such
as Dipper may start it through Dagster's API. Its optional `ref` setting is
listed in `contract.json` under `dbt_jobs`. With no `ref`, manual and sensor
runs use the usual project and mounted client settings.

For a publication, set the run tag `analytics/dbt-scope=changes`. This uses the
same-day automatic selection: dbt's changed nodes and their descendants plus
any data changes since that build. If no compatible selective plan is available,
the run stops before writing. A queued publication therefore cannot consume a
load event. Check the last build and request an ordinary build explicitly if
necessary.

Of the jobs marked startable, only `dbt_build` carries `analytics/job-role: build`.
Draft and history trim checks carry `check`, and jobs that drop models or
scratch schemas carry `maintenance`. These roles describe the job independently
of the lane it queues in.

To build an approved revision, set `executionParams.runConfigData` in
Dagster's GraphQL launch request to:

```json
{"ops": {"build_dbt_project": {"config": {"ref": "<full commit ID>"}}}}
```

A build with a `ref` requires a mounted client repository and reads both the
project and the root `client.yaml` from the resolved commit. It uses those
settings for `dbt deps` and the build. It fails rather than falling back if
the commit cannot be read or its `client.yaml` is missing or invalid. The
build still writes into the usual serving namespace, not a scratch namespace.

After the build succeeds, the `STEP_OUTPUT` event for step
`build_dbt_project` and output `result` reports the resolved commit ID. In
GraphQL, read the `ExecutionStepOutputEvent` with that `stepKey` and
`outputName`; in its `metadataEntries`, the `TextMetadataEntry` with
`label: "commit"` holds the ID in `text`. For publish, require a successful
run with this exact approved commit ID; do not rely on logs or a moving
branch or tag.

### Dropping a removed model, seed, or snapshot

dbt never drops the table or view of a model, seed, or snapshot that is gone.
Once one is removed from the client project, the startable job
`dbt_model_drop` takes its name as `model` and drops the relation of that name
in the environment's `<environment>_staging`, `_intermediate`, `_marts`,
`_seeds` and `_snapshots` schemas
([ADR 0061](../../docs/adrs/0061-delete-data-through-named-jobs.md),
[ADR 0062](../../docs/adrs/0062-read-seeds-and-snapshots-from-every-layer.md)).
A snapshot's table holds history nothing else can rebuild, so a caller
confirms with a person before it starts the job for one. It first
parses the project at the latest commit, read as `dbt_build` reads it, and
fails with the reason while any node there, enabled or not, is called or
aliased `model`: a model the client still has, or any model of the toolkit's
package, stays. Its metadata names the `model`, each relation it `dropped`,
and the `commit` it checked when the client repository is mounted; run again,
it drops nothing and succeeds. It holds the `dbt_project` exclusive resource,
so it never runs during a build, queues in the `work` lane, never retries, and
`contract.json` lists it under `drop_jobs`.

## Checking a draft

`dbt_check` checks a draft of the client's dbt project before it is published,
for a tool that writes the client's models for a person, such as Dipper. It
needs the client repository mounted ([where a run reads the
project](#where-a-run-reads-the-project)). It requires `ref`, the branch, tag or
commit ID that holds the draft, and `name`, lowercase letters, digits and
underscores that name the scratch build. By default it uses the mounted client
settings. Set `config_from_ref: true` to use the root `client.yaml` from the
same commit for dependency installation, parsing and building. If that commit
does not contain `client.yaml` as a regular file, the check fails.

The run reads the project from that commit, runs `dbt parse` and the
[model checks](#model-checks) and `analytics_missing_raw_tables`, drops what
an earlier check of that name left after selecting the work, then runs
`dbt build` with the selected tests into the
namespace `<environment>_check_<name>`, so its schemas, such as
`development_check_orders_marts`, sit apart from the ones people read. Just as
in `dbt_build`, `dbt_check` skips toolkit
staging whose raw tables have not loaded yet (logging one warning and reporting
`skipped_raw_tables` and `skipped_models` in both output and failure metadata);
client models and tests that depend on skipped staging are rejected before
building, missing client sources that it builds from still fail the check, and if skipping leaves zero models or tests to
run, `dbt_check` fails at `step: "build"` rather than reporting a vacuous pass. A run of underscores in the name becomes one there, so a staging model's name, such as
`stg_helpdesk__tickets`, makes a namespace dbt accepts.

When the environment's namespace keeps a successful build (see [building
after loads](#building-after-loads)) rendered with the same settings, the
check builds only what the draft changes: the nodes that differ from that
build, everything that depends on them, the model of each changed unit test,
each node from one that unions a source's connections to a changed one,
toolkit staging that build left out that has loaded since, each node whose
`ref` or `source` now resolves to another node or whose tags changed and
what depends on it, and
every function, with their tests. It reads every other node from
that build's relations in the environment's namespace (dbt's `--defer
--favor-state --defer-state`), and its `deferred_to` metadata names that namespace. A
breakage downstream of the draft still fails the check.

The check stops before replacing scratch if there is no compatible build,
dbt finds no runnable changes, a dependency failed a test, the project cannot
be narrowed safely or a macro changed. For seeds over 1 MiB, the saved and
current content digests must match. Run a successful `dbt_build` with
`ANALYTICS_DBT_STATE_PATH` set before checking individual drafts.

The queue serializes warehouse checks and writers with the existing
`analytics/exclusive-resource=dbt_project` tag. `dbt_rules` remains independent.
Only an explicit `analytics/dbt-scope=project` run tag or a pinned project
check with `config_from_ref: true` requests the whole project in scratch.
These checks do not defer. A narrowed run selects each selected model's tests (`--indirect-selection
eager`) whatever the flags say. A deferred table
holds the rows of that build, not those loaded since. A check that a build of
the environment's namespace overlapped, on DuckLake or Snowflake, may have
read two builds: it fails and asks for a rerun. The
step's output metadata, which Dagster's API returns, names the commit, the
namespace, how many nodes failed, and each model's and test's outcome: its
status, the rows the warehouse says it wrote where the warehouse says, and how
many rows broke a failed test. The report includes `config_source` (`mounted`
or `commit`). On a successful check with `config_from_ref: true`, `relations`
lists the dbt node ID, catalog, schema and actual table or view name for each
model that built. It holds no row of data. A failed check fails the run with
metadata as far as dbt got. The job never retries and carries the startable tag,
and `contract.json` lists it with its settings, and the labels of its
metadata under `dbt_jobs.metadata`.

`dbt_staging_owners` parses the currently deployed project in the environment's
normal namespace with build flags, without running hooks or executing models.
A toolkit staging build marks each view with its dbt model ID in the warehouse
comment. Replacing the view does not give its replacement that ID. Leave
`persist_docs.relation` off for toolkit staging views: a build refuses that
setting because it asks dbt to write documentation to the same comment.
A source drop asks for the project check as well:
the resulting physical staging names include client aliases. The check runs
beside the drop in the rules lane and needs no separate action from the caller.

`dbt_rules` takes the same settings and stops after the model checks: it
runs `dbt parse` and the model checks, builds nothing and opens no warehouse.
It reports as `dbt_check` does, with `step` (`parse` or `rules`) and every
problem at once, so a tool that saves a draft names everything the draft
breaks in seconds. It queues in the `rules` lane, so it runs beside a load
even on a DuckDB target
([ADR 0060](../../docs/adrs/0060-check-a-drafts-rules-beside-any-run.md)). It
never retries, carries the startable tag, and `contract.json` lists it.

A later check with the same name drops that build first, then builds its own. A
scratch namespace holds a copy of the client's models, so its schemas need the same access care
as the real ones. `dbt_check_drop` removes one
([ADR 0061](../../docs/adrs/0061-delete-data-through-named-jobs.md)): it takes
the check's `name` and drops every schema of `<environment>_check_<name>`,
working the schemas out from the toolkit's naming on the client project's
latest commit, and refuses while a `dbt_check` of that name is queued or
running. Its metadata names the namespace and each schema it `dropped`; run
again, it drops nothing and succeeds. It queues in the `check` lane, never
retries, and `contract.json` lists it under `drop_jobs`.

## dbt documentation site

The `dbt_docs` job runs `dbt docs generate --static` and writes the single
self-contained page to `/var/lib/analytics/docs/index.html`, the Compose `docs`
volume that the [docs site](../../deploy/compose/README.md#dbt-documentation-site)
serves. It then runs [dbt-colibri](https://github.com/b-ned/dbt-colibri) on the
same manifest and catalog and writes a column lineage page to
`lineage/index.html`. Colibri traces columns by parsing each model's compiled
SQL, so a trace can be wrong for SQL it cannot resolve.

The job runs dbt through the same runner as `dbt_build`, on the project
`dbt_build` reads: the image's copy at `DBT_PROJECT_DIR`, or the latest commit
of a mounted client repository (`ANALYTICS_CLIENT_REPO`). The site covers the
client's models and the toolkit models its sources enable, and a failed run
names the error dbt printed.
It documents the namespace named by `ANALYTICS_ENVIRONMENT`, so it reads
the `<environment>_staging` and `<environment>_marts` schemas. It refuses to
start without a known environment. The catalog has column types and table sizes
only for relations built in that namespace. For the lineage page, the job fills
the columns of unbuilt models from their declarations. The page holds no table
rows. The job turns off dbt's and Colibri's usage statistics
(`DO_NOT_TRACK=1`), and builds, loads and grants nothing. It stages both pages
beside their targets and renames them into place only after both build, so a
failed build keeps the previous site.

`dbt_docs_release_sensor` requests one build per transformations image, keyed
by `DAGSTER_CURRENT_IMAGE`, so each release rebuilds the site within five
minutes. That key is spent once its first run starts, so a failed run retries
itself up to twice. The sensor ships stopped. Launch `dbt_docs` by hand to refresh table
sizes between releases.

Colibri uses the separately locked `lineage/` environment. Images install it
at `/opt/lineage` and set `COLIBRI_EXECUTABLE=/opt/lineage/bin/colibri`.
Worktree setup also syncs `lineage/.venv`; to prepare it by hand, run
`uv sync --project packages/transformations/lineage --frozen` from
`connectors/`.
