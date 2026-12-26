- `pnpm dipper host setup <client>` takes a Linux machine from nothing to a client's running Dipper on
  DuckLake: its own account, repo, passwords, connector images, services, private ports, HTTPS address,
  a separate Docker for code runs, and a nightly backup on the machine. It ends with `host doctor`.
  Running it again with only the client's name carries on after a failure, or starts the versions the
  client's repo now pins ([how](../docs/new-client.md#set-up-a-client-on-a-linux-machine)). Upgrade step: none.
