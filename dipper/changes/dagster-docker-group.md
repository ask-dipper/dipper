- On Linux, `pnpm client:restart` now gives Dagster the group that owns Docker's socket, so it can
  start jobs. Before, every load, build and lake job failed as it started unless the host had set
  `DOCKER_SOCKET_GID` in `connectors.env`. A value set there still wins. Upgrade step: update the
  checkout you run `pnpm client:restart` from, then restart each client on a Linux host.
