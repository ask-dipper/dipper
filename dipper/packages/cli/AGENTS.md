# packages/cli

The `dipper` command: a thin adapter that runs a command from `@dipper/core` and prints its
envelope as JSON. The repo's [AGENTS.md](../../AGENTS.md) rules apply here too.

- `src/shared-main.ts` parses arguments and picks where a call goes. `src/remote/` is everything about
  a Dipper on another machine: sign-in, HTTP, its help, and the MCP bridge. `src/local.ts` runs a
  command on this machine's stack, on its web server or in this process. `src/execute.ts` prints the
  result either way ([concept/commands.md](../../concept/commands.md#the-cli)).
- `src/secret-input.ts` lists the commands that take a secret, and asks for it hidden at a terminal.
  A new command that takes one gets an entry there.
- `src/cli.ts` is the CLI in this repo, and `src/main.ts` only wires it to the process. Tests call
  `main` in `cli.ts` through `test/fake-host.ts`, since a process per test is slow.
- `src/remote-main.ts` is the client people install, which the web server bundles into one file
  (`packages/server/src/cli-download.ts`). What it reaches may use nothing of core that needs a
  stack; that package's test fails on any module that slips in.
- Run it from `dipper/` as `pnpm dipper --as <email> <command> '<input as JSON>'`. The person
  comes from the client repo's `access.yaml`. `pnpm dipper --help` lists every command with its
  role.
- `pnpm --silent dipper mcp --as <email>` serves the MCP tools over stdio for an agent on this
  machine ([concept/external-mcp.md](../../concept/external-mcp.md#local-mcp)). `--silent` keeps
  pnpm's own line off stdout, which carries only MCP messages. `--profile analyst` and
  `--read-only` narrow it. The server itself is in `packages/mcp-server`.
- `src/ask.ts` is `dipper ask`: it sends a message, waits, and prints the reply through the same
  caller as other commands, including in the installed client.
- A new command needs nothing here: add it to the registry in `packages/core`. Only the few
  operator commands that are not registry commands (`validate`, `feedback-review`, `host`) live in this
  package. `validate` also has a registry command, `workspace.validate`.
- `src/host.ts` is `dipper host <verb>`: each verb starts a script in `scripts/` or `stack/` with the
  arguments given. Put the work in the script, and only the verb here.
- The CLI is the one place, with the web server's logger, allowed to print.
