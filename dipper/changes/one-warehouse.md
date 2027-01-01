- Breaking: Snowflake is the only warehouse a workspace can use. DuckLake and MotherDuck are gone, with
  `dipper host lake-reader`, the `ducklake.time_travel_days` setting, and the `ducklake` and
  `motherduck` choices of `pnpm client:new`. Upgrade step: none on Snowflake. Keep a workspace on
  DuckLake or MotherDuck on the release it has, or set up a new one on Snowflake and load its
  history again. Nothing moves the data for you.
- Breaking: `dipper host setup` takes the workspace's two Snowflake logins from a private file, with
  `--snowflake`. Upgrade step: add it when you [set up a new client](../docs/new-client.md#set-up-the-client).
- The made-up Acme workspace keeps its data in one DuckDB file. Upgrade step: none. `pnpm stack` makes
  the file the next time it runs.
