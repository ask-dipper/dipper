# Dipper Connectors

[Dipper](https://github.com/ask-dipper/dipper) brings your company’s data together, turns it into
something useful and sends it where it’s needed. This standard library of connectors is the first
step: it loads data from tools like Shopify, Klaviyo and Google Ads into your warehouse. The library includes loaders, staging models
and schedules for keeping the data up to date.

**Using Dipper?** [Connect a tool](https://github.com/ask-dipper/dipper/blob/main/dipper/docs/guide/connect-a-tool.md)
in the app or chat. You can load history, schedule updates and check a run without
working in this folder.

**Working on the library?** [Browse the sources](#sources), [run a local check](#quickstart)
or [read the roadmap](ROADMAP.md).

> [!WARNING]
> **Public preview.** Read the [changelog](CHANGELOG.md) for breaking changes and
> upgrade steps. Please [report problems](https://github.com/ask-dipper/dipper/issues/new/choose).

## From source to staging

- [dlt](https://dlthub.com) loads historical records and incremental updates into raw tables.
- dbt Core turns those tables into staging models with consistent names and types.
  Build your own models on staging rather than raw data.
- Dagster runs each load on the schedule you choose, in your reporting time zone.

Each workspace has its own Docker stack and warehouse. The library supports
Snowflake, through an adapter that lets other warehouses be added. Offline checks use DuckDB. Metrics, dashboards and business
marts live outside the library ([ADR 0039](docs/adrs/0039-focus-the-toolkit-on-source-pipelines.md)).

## Sources

| Area | Sources |
| --- | --- |
| Store | Shopify orders, customers, products, inventory, discounts, sessions, costs, gift cards, store credit, subscriptions and landing pages; Squarespace orders, transactions, products, inventory, contacts and discounts |
| In-person sales | Square, PayPal POS (formerly Zettle) |
| Creator sales | [Gumroad](packages/ingestion/docs/sources/gumroad.md), [Patreon](packages/ingestion/docs/sources/patreon.md) |
| Marketing | Google Ads, Meta Ads, TikTok Ads, Klaviyo, Postscript, Impact Radius, Northbeam, [Northbeam touchpoints](packages/ingestion/docs/sources/northbeam-touchpoints.md) |
| Analytics | Google Analytics 4, Google Search Console, [RetailNext](packages/ingestion/docs/sources/retailnext.md) |
| Customer experience | Gorgias, Okendo, Fairing, Loop Returns, Rivo, Roster |
| Fulfillment | Extensiv, VeraCore |
| Accounts payable | [BILL](packages/ingestion/docs/sources/bill.md) vendors, bills, documents and optional XLSX rows |
| Warehouses and files | BigQuery, Snowflake, Google Sheets |

Each source has a guide in [`packages/ingestion/docs/sources/`](packages/ingestion/docs/sources/).
`contract.json` lists every source name under `client_yaml.lanes`.

## How Dipper uses the library

Dipper reads the staging tables and starts loads, custom pipes and dbt checks through
Dagster. The library publishes a contract so a workspace can upgrade its connectors
without changing its app version:

- `contract.json` lists the staging models, the jobs that are safe to start by hand, the jobs
  that delete data by name, the shape of each `client.yaml` block and settings file, each
  source's connector, and where a client's own pipes live
  ([ADR 0042](docs/adrs/0042-ship-a-contract-with-each-release.md),
  [ADR 0061](docs/adrs/0061-delete-data-through-named-jobs.md)).
  Each package's `tests/test_contract.py` keeps it equal to the code.
- Job, schedule and run tags name what Dipper may start, the dataset a load writes, a
  schedule's cadence and time of day, and a run's lane
  ([ADR 0046](docs/adrs/0046-tag-the-schedules-client-yaml-times.md),
  [ADR 0063](docs/adrs/0063-let-a-client-name-the-time-of-day-a-daily-load-runs.md),
  [ADR 0053](docs/adrs/0053-name-each-loads-dataset-on-its-job.md),
  [ADR 0060](docs/adrs/0060-check-a-drafts-rules-beside-any-run.md)).

You can also run the library without the app. The rest of this guide covers working
directly in `connectors/` ([ADR 0098](docs/adrs/0098-name-the-standard-library-dipper-connectors.md)).

## Quickstart

Install Docker with Compose, Python 3.12 or newer, and `uv` or `pipx`. Then clone the
[repository](https://github.com/ask-dipper/dipper) and work in its `connectors/` folder:

```sh
cd connectors
./scripts/platform local check
```

This checks what your copy changes compared with `main`. It runs at low priority, and waits
up to ten minutes while another check, Dagster run or dbt build is running on the machine.
Set `HEAVY_CHECKS_FULL_SPEED=1` to run it right away at full speed
([checks](deploy/compose/README.md)). Only CI runs every package with every dbt test.

To start the local services and check that they come up:

```sh
./scripts/platform local up
./scripts/platform local smoke
```

Dagster opens at [localhost:3000](http://localhost:3000). The smoke check waits for each
Dagster code location to load, launches `scaffold_check` in both, and builds the
password-protected dbt docs site. It serves no fixture data and doesn't prove a full business
pipeline. Snowflake behavior needs a separate development Snowflake check.

```sh
./scripts/platform local check ingestion  # Or another folder of packages/, or sample-client
./scripts/platform local logs --tail 100
./scripts/platform local down             # Keeps named volumes
./scripts/platform help
```

Run `local up` again after source or dependency changes to rebuild the installed packages.
See [deployment and state](deploy/compose/README.md) for environment settings.

## Configure for your business

Each business keeps its own client repository, and the
[sample client](examples/sample-client/README.md) is the template. Its `client.yaml` names the
sources to run, their schedules, the warehouse and the reporting time zone. Its `.env` holds
passwords and the host folder of source settings files, such as `shopify.json` or
`google_sheets_<connection>.json`. See
[settings each service reads](deploy/compose/README.md#settings-each-service-reads).

## Map

```text
packages/
  client-config/     # client.yaml parsing, cadence lanes and shared run tags
  ingestion/         # dlt sources and the ingestion Dagster code location
  transformations/   # dbt project and the transformation code location
deploy/
  dagster/           # Control-plane configuration
  compose/           # Local, CI and development Compose configuration
examples/
  sample-client/     # Template client repository
scripts/             # Platform dispatcher and shared validation
docs/
  adrs/              # Accepted architecture decisions
.agents/             # Shared agent configuration
contract.json        # What users of the toolkit may rely on
```

Each folder with its own rules has an `AGENTS.md`, with a `CLAUDE.md` link to it, for coding
agents. Python packages use `src/` and `tests/`, each with its own dependencies, uv lockfile
and build environment.

## Contributing

Dipper isn't accepting outside pull requests right now, but
[issues](https://github.com/ask-dipper/dipper/issues) are welcome. The team works from the
[contributing guide](CONTRIBUTING.md) and these references:

- [Development setup](docs/development.md): Worktrunk worktrees, and two local stacks side
  by side
- [Architecture decisions](docs/adrs/README.md) and
  [engineering standards](engineering-standards.md), which set the current direction
- [Roadmap](ROADMAP.md): the current focus, and when a source is done
- [Shared terminology](GLOSSARY.md)

Enable the repository's commit hook once per clone. For a file here it runs
[the connector library’s hook](.githooks/pre-commit), which blocks secrets, client names, data files
and files over 500 KB. It needs [gitleaks](https://github.com/gitleaks/gitleaks), uv and Node 24:

```sh
git config core.hooksPath .githooks
```

See [what's changed](CHANGELOG.md).

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
