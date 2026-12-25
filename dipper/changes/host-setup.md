- `pnpm dipper host setup <client>` takes a Linux machine from nothing to a client's running Dipper on
  DuckLake: its own account, repo, passwords, connector images, services, private ports, HTTPS address
  and a nightly backup on the machine. It ends with `host doctor`, and running it again carries on after
  a failure ([how](../docs/new-client.md#set-up-a-client-on-a-linux-machine)). Upgrade step: none.
- `pnpm client:restart` copies the release's sandbox image to the Docker daemon that
  `DIPPER_SANDBOX_DOCKER_HOST` names, for a web app whose code runs have a daemon of their own.
  Upgrade step: none.
