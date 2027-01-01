# End-to-end check

`pnpm e2e` runs Dipper with [its standard connector library](../../connectors/README.md) in Docker. It creates a fresh client repository, a local DuckLake with its own Postgres catalog, a Postgres of its own for Dipper's action log and settings, and a synthetic HTTPS API. It does not use any client's credentials, data, warehouse, or compute. The separate [Snowflake drill](snowflake-check.md) uses dedicated development infrastructure only, and [`--motherduck`](motherduck-check.md) runs this same check on a disposable MotherDuck database.

## What it checks

- **A custom pipe.** Draft a pipe for the local Petstore fixture, enter its made-up key, test and publish the pipe, and load two synthetic records. Turn on its schedule, preview and apply a four-hour weekday calendar at :17, verify the cron in Dagster, undo it, change its regular cadence, and turn it off. Check and publish a staging model and a mart in dbt, publish a cube, and confirm that Cube counts exactly two pets. Score the pets in a function, write the scores to the warehouse, build a model and a cube over them, and confirm that a second write changes the metric. Then remove it all, in the order the agent follows: the cube, both models, with Dipper Connectors' `dbt_model_drop` deleting their tables, the pipe, whose load leaves Dagster, the data it loaded, which Dipper Connectors' `source_drop` deletes, and its key.
- **The source library.** Confirm Dipper lists Shopify orders without credentials and with no Shopify load enabled. It does not contact Shopify.
- **Trim Shopify order history.** Load three made-up orders from the Shopify HTTPS fixture of Dipper Connectors' own rehearsals (`rehearsal.yaml` in its Compose files) on the private Docker network. An order placed in 2025 but updated in 2026 must disappear. The two 2026 days keep their exact Cube counts. Check that the trim logs the removed order and its detail, links a reporting build, and does not change dbt or Cube definitions. Then run the nightly `lake_compaction` and `lake_maintenance` jobs, and check that the numbers stay.

The scratch developer submits made-up keys through the web API using an in-memory sign-in and a locally captured email link. Other steps run Dipper CLI commands as people in the scratch repo. A path stops at its first failed step. The check does not cover the browser UI, chat, live provider behavior, or Snowflake.

## Run it

Use a local Docker engine and Python 3. The check builds Dipper Connectors from this repo's `connectors/`. No settings file or client setup is needed. The first run may download public build dependencies and images; the data path runs locally.

```sh
pnpm e2e                  # all paths
pnpm e2e --path petstore      # just the custom pipe
pnpm e2e --path history-trim  # just Shopify history trim
pnpm e2e --bucket         # bucket-backed reader at a pinned Dipper Connectors release
pnpm e2e --motherduck <token file>  # the same paths on MotherDuck
pnpm e2e --keep           # leave this run's local stacks up for inspection
```

The engine must share the scratch folder, which is in `TMPDIR`, and this checkout. Docker Desktop shares both already. Colima shares your home folder by default, but not macOS's own `TMPDIR`, so set `TMPDIR` to a folder it shares, such as one in your home folder. The engine must also publish container ports on this machine. Dagster starts loads through the engine's own Docker socket, `/var/run/docker.sock`. Its containers join the group that owns that socket, which the check looks up, so its permissions stay as they are.

Run `pnpm e2e` when a change affects how the app and connector library work together. Use `pnpm test:stack` for Dipper's own synthetic stack tests. Neither command targets a real client.

Each run gets unique Compose project names, fresh volumes, and automatically assigned loopback ports. It normally removes its containers, network, and volumes on exit. The runner prints the scratch folder, where it writes `report.md` and, on failure, service logs. With `--keep`, it prints the two project names; remove only those projects when done inspecting them. Rerunning the check does not replace a kept run.

The bucket run builds the ingestion image of the Dipper Connectors release that `stack/e2e-bucket.sh`
names, so the checkout needs that release's tag. The DuckDB in that image writes 3,000 made-up rows
to a DuckLake in a local S3 service. No Dipper Connectors job runs.
Cube reads a known row from Parquet. The developer SQL command and the Data page’s
`mart.rows` read the same table. The check tries to overwrite and delete an object with
the reader identity, then restarts Cube with a bad key and verifies readiness fails.
