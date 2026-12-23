# packages/cli

The `dipper` command: a thin adapter that runs a command from `@dipper/core` and prints its
envelope as JSON. The repo's [AGENTS.md](../../AGENTS.md) rules apply here too.

- `src/cli.ts` parses arguments and runs the command; `src/main.ts` only wires it to the process.
  Tests call `main` in `cli.ts` with a fake output, since a process per test is slow.
- Run it from the repo root as `pnpm dipper --as <email> <command> '<input as JSON>'`. The person
  comes from the client repo's `access.yaml`. `pnpm dipper --help` lists every command with its
  role.
- `pnpm --silent dipper mcp --as <email>` serves the MCP tools over stdio for an agent on this
  machine ([concept/external-mcp.md](../../concept/external-mcp.md#local-mcp)). `--silent` keeps
  pnpm's own line off stdout, which carries only MCP messages. `--profile analyst` and
  `--read-only` narrow it. The server itself is in `packages/mcp-server`.
- A new command needs nothing here: add it to the registry in `packages/core`. Only the few
  operator commands that are not registry commands (`validate`, `feedback-review`, `host`) live in this
  package. `validate` also has a registry command, `workspace.validate`.
- `src/host.ts` is `dipper host <verb>`: each verb starts a script in `scripts/` or `stack/` with the
  arguments given. Put the work in the script, and only the verb here.
- The CLI is the one place, with the web server's logger, allowed to print.
