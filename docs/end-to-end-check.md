# End-to-end check

`pnpm e2e` runs Dipper and [Pipelines](https://github.com/ask-dipper/pipelines) together in Docker. It creates a fresh client repository, a local DuckLake with its own Postgres catalog, and a synthetic HTTPS API. It does not use any client's credentials, data, warehouse, or compute. There is no Snowflake mode. Any separate Snowflake compatibility check must use dedicated test infrastructure, not a scratch database on a client's compute.

## What it checks

- **A custom pipe.** Draft a pipe for the local Petstore fixture, enter its made-up key, test and publish the pipe, and load two synthetic records. Turn on its schedule, preview and apply a four-hour weekday calendar at :17, verify the cron in Dagster, undo it, change its regular cadence, and turn it off. Check and publish a staging model and a mart in dbt, publish a cube, and confirm that Cube counts exactly two pets. Then remove it all, in the order the agent follows: the cube, both models, with Pipelines' `dbt_model_drop` deleting their tables, the pipe, whose load leaves Dagster, the data it loaded, which Pipelines' `source_drop` deletes, and its key.
- **The source library.** Confirm Dipper lists Shopify orders without credentials and with no Shopify load enabled. It does not contact Shopify.
- **Trim Shopify order history.** Load three made-up orders from a Shopify HTTPS fixture on the private Docker network. An order placed in 2025 but updated in 2026 must disappear. The two 2026 days keep their exact Cube counts. Check that the trim logs the removed order and its detail, links a reporting build, and does not change dbt or Cube definitions.

The scratch developer submits made-up keys through the web API using an in-memory sign-in and a locally captured email link. Other steps run Dipper CLI commands as people in the scratch repo. A path stops at its first failed step. The check does not cover the browser UI, chat, live provider behavior, or Snowflake.

## Run it

Use a local Docker engine, Python 3, and a Pipelines checkout next to Dipper. Set `DIPPER_E2E_PIPELINES_DIR` to use a different checkout. No settings file or client setup is needed. The first run may download public build dependencies and images; the data path runs locally.

```sh
pnpm e2e                  # all paths
pnpm e2e --path petstore      # just the custom pipe
pnpm e2e --path history-trim  # just Shopify history trim
pnpm e2e --bucket         # bucket-backed reader at the pinned Pipelines revision
pnpm e2e --keep           # leave this run's local stacks up for inspection
```

Run `pnpm e2e` to check changes that cross the Dipper–Pipelines boundary. Use `pnpm test:stack` for Dipper's own synthetic stack tests. Neither command targets a real client.

Each run gets unique Compose project names, fresh volumes, and automatically assigned loopback ports. It normally removes its containers, network, and volumes on exit. The runner prints the scratch folder, where it writes `report.md` and, on failure, service logs. With `--keep`, it prints the two project names; remove only those projects when done inspecting them. Rerunning the check does not replace a kept run.


The bucket run needs a Pipelines checkout containing the merge of
[PR 297](https://github.com/ask-dipper/pipelines/pull/297). It builds the loader from
that revision and writes 3,000 made-up rows through Pipelines into a local S3 service.
Cube reads a known row from Parquet. The developer SQL command and the Data page’s
`mart.rows` read the same table. The check tries to overwrite and delete an object with
the reader identity, then restarts Cube with a bad key and verifies readiness fails.
