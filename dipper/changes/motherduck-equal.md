- MotherDuck now works as DuckLake and Snowflake do. Cube connects to the client's own database
  alone, and can reach MotherDuck at all: Cube's image has no certificates, so earlier versions
  failed to connect. Old snapshots are deleted after 7 days, or the days
  `ducklake.time_travel_days` sets on the Settings page, once the workspace runs a Dipper Connectors
  version that does so. `pnpm e2e --motherduck` [tests it all](../docs/motherduck-check.md) on a
  disposable database. Upgrade step: in an existing MotherDuck client's `cube.js`, add
  `driverFactory: () => dipper.motherDuckDriver(process.env),` below the
  `...dipper({ model: ... })` line.
