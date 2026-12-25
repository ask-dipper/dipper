- `pnpm dipper host doctor <client>` checks that everything a client runs on this machine works: its
  containers, web app, Dagster, disk space, and any job whose last run failed. It starts a harmless
  job, since containers can all be healthy while no job can start. `pnpm client:restart` now ends
  with the same test job, and exits with 1 when jobs can't run
  ([check a stack](../docs/new-client.md#check-that-a-stack-works)). Upgrade step: none.
