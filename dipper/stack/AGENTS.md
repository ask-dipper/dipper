# stack

The scripts and Docker files behind `pnpm stack`, `pnpm e2e`, and every `pnpm` command that
runs against a client. The repo's [AGENTS.md](../AGENTS.md) rules apply here too.

- `client.sh` picks the client (`DIPPER_CLIENT_DIR`, or Acme) and its ports, then runs the
  command it is given. Acme uses Cube 4000, Postgres 5432, and Smokescreen 4750;
  another client adds its `DIPPER_PORT_OFFSET`, so stacks run side by side, and so does a
  checkout with [an Acme stack of its own](#an-acme-stack-of-your-own).
- `down.sh` is `pnpm stack:down`: it deletes a checkout's own Acme stack and its data, and refuses
  the shared one and every client's.
- `scratch.sh` puts the temporary files of `test.sh` and `e2e.sh` where Docker on a Mac can read them.
- `host.sh` refuses a client whose `dipper.env` names another machine in `DIPPER_HOST`, and warns
  when it names none. `client.sh`, `restart.sh`, and `web.sh` check it first; Acme is exempt.
- `web-service.sh` lets `restart.sh` run a client's live web app, the systemd `--user` service
  its `dipper.env` names in `DIPPER_WEB_SERVICE`, from the pinned release, through a drop-in.
- `web-server.sh` starts the web server for `web.sh` and `pnpm tunnel`, and refuses a client's
  second one while its `web.lock` names a server that runs. Acme takes no lock. With
  `DIPPER_STACK_WAIT_SECONDS`, it first waits that long for the client's Postgres.
- `env.sh` loads the client's `.env`, then this repo's. Only the child process sees the values:
  never print them or read `.env` yourself.
- `up.sh` is `pnpm stack`: for Acme it brings the lake up to date and makes the repo copy first, then
  starts `compose.yaml` (in `dipper/`) and builds the sandbox image, which code runs and
  functions start from. `pnpm demo` builds that image in the background instead.
- `restart.sh` is `pnpm client:restart <client>`: it restarts a client's Dipper Connectors stack, its
  Dipper stack, and the web app with chat, in the background, unless a load is running. Dipper
  runs from a checkout of the release tag the client's `dipper.env` pins, in
  `~/.dipper/releases/<version>` for stable or `~/.dipper/releases/nightly-<commit>` for nightly
  ([docs/release-policy.md](../docs/release-policy.md)).
- `toolkit.sh` finds the connector release a client pins for `restart.sh`: the commit in this repo
  its images were built from, and the contract and Compose files there. `scripts/client-toolkit.test.ts`
  tests it.
- `web.sh` is `pnpm web [--chat] [client]` and `pnpm web:chat [client]`: it resolves a client
  folder or name in `clients/` beside this checkout, builds the MCP view, and starts the dev web server through
  `client.sh`.
- `backup.sh` is `pnpm dipper host backup`: it copies a stack's database and data folder into a private
  folder outside every repo, with the steps to restore them.
- `lake-reader.sh` is `pnpm dipper host lake-reader`: during a lake move, it compares a
  restored volume with the lake's catalog (`lake-check.sh`), then changes a client's three lake reader
  settings and recreates Cube.
- `e2e.sh` is `pnpm e2e` ([docs/end-to-end-check.md](../docs/end-to-end-check.md)); `e2e/client`
  is the scratch client repo it starts from, `e2e/motherduck.*` is for its `--motherduck` option
  ([docs/motherduck-check.md](../docs/motherduck-check.md)), and `e2e-bucket.sh` runs its bucket-backed lake path.
- `snowflake.sh` is the opt-in `pnpm e2e:snowflake` drill ([docs/snowflake-check.md](../docs/snowflake-check.md)),
  with `snowflake.compose.yaml`. It has no default client, connection, or database.
- `portability.compose.yaml` runs a second Cube on the copied model in `fixtures/portability`
  for the Cube portability stack test only.
- `cube/`, `sandbox/`, and `smokescreen/` hold each service's Docker files. `cube/` also holds Dipper's part of Cube's configuration.
  `lake.compose.yaml` lets a client's Cube read a lake another stack loads, and
  `lake-bucket.compose.yaml` one kept in a bucket.
- After changing anything here, run `pnpm test:stack`. Shell scripts must pass ShellCheck
  (`pnpm check:shell`).

## An Acme stack of your own

`pnpm stack` runs one Acme for the whole machine, and starting it from a second worktree replaces the
first one's containers. To run yours beside it, pick a number from 1 to 99 that no other stack uses
(`docker ps` shows the ports taken), then from your worktree's `dipper/`:

```bash
(umask 077 && echo DIPPER_PORT_OFFSET=7 >> .env)
pnpm stack
```

Every `pnpm` command in that worktree then uses its stack: Compose project `dipper_acme-<worktree>`,
data in `~/.dipper/acme-<worktree>`, and Cube on 4007, Postgres on 5439 and Smokescreen on 4757.
Images are shared. `pnpm test:stack` needs none of this: each run has a stack of its own.

Run `pnpm stack:down` when you finish, and before you remove the worktree. A stack left running keeps
the shared VM and its memory in use, so the Mac mini stops one 4 hours after it started. Its data
stays, and `pnpm stack` starts it again.
