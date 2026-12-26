- `pnpm dipper host update <client>` moves a client to the latest stable releases of Dipper and Dipper
  Connectors, waits for running loads, and puts the old versions back when the new ones don't come up. A
  release that needs steps waits until you name it with `--reviewed`. A client made by `host setup`
  runs it each night ([how](../docs/new-client.md#update-a-client)). Upgrade step: none.
