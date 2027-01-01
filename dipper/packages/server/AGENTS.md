# packages/server

The web server: one Node process that serves the web app's client, runs commands, hosts chat,
serves external MCP, and runs the timers. The repo's [AGENTS.md](../../AGENTS.md) rules apply here
too. [ARCHITECTURE.md](ARCHITECTURE.md) draws how the parts connect. The client is
[packages/ui](../ui/AGENTS.md).

## Where things are

- `src/main.ts` starts the server (`pnpm web` in `dipper/`): it opens the stores, starts the
  agent, mounts the routes in `src/server.ts`, and starts the timers in `src/timers.ts`. What a
  timer does is a pass in core's `passes/work.ts`, never here.
  *(advice)*
- `src/commands.ts` is the one JSON endpoint that runs a command as the signed-in person.
  `src/chat.ts` is the chat's routes, which run core's `conversation.*` commands and stream events,
  and `src/agent-ports.ts` is what commands and timers may ask of the agent, on only while chat is.
  `src/held-answers.ts` lends a chart in no conversation a page while its PNG is drawn.
  `/mcp` mounts `@dipper/mcp-server`.
  *(advice)*
- `src/person.ts` decides who is asking: a sign-in, a token, or `?as=` on this machine.
  `src/sign-in.ts` and `src/oauth.ts` hold Better Auth, invites, and email. *(advice)*
- `src/cli-download.ts` bundles the CLI people install from `packages/cli` and serves it at `/cli/`.
  It finds the package by its path beside this one. *(advice)*
- `src/client.ts` serves the client from `packages/ui`: Vite while developing, or the built files
  in `packages/ui/dist`. `src/view.ts` reads the built `view.html` that MCP hosts draw results in.
  Both find `packages/ui` by its path beside this package. *(advice)*
- `src/telemetry/log.ts` is the server's logger, the only module here that prints. Core's
  `crash.ts` says where in Dipper's source an error came from.
  *(check: `oxlint.config.ts`)*
- `src/index.ts` is what other packages import: only `onFreePort`, for the client's Storybook
  launcher. *(advice)*

## Rules

- A new thing a page needs from the server is a command in `packages/core`, called through the
  client's `api.ts`, not a new server route. *(advice)*
- `src/routes.ts` lists every address the server answers with the commands it carries, or why it has
  none. A route parses, calls `runCommand`, and sends the reply, and never changes a store itself.
  *(check: `scripts/checks/cli.ts`)*
- Import nothing from `packages/ui`. A test that checks client code belongs in `packages/ui`.
  *(check: `dependency-cruiser.config.js`)*
- Only `src/sign-in.ts` opens Postgres itself; every other store comes from `@dipper/core`.
  *(check: `dependency-cruiser.config.js`)*

## Tests

- `test/server-harness.ts` starts a server on Acme, `test/sign-in-harness.ts` signs people in,
  and `test/http-harness.ts` calls it.
  *(advice)*
- Run one file with `pnpm test packages/server/src/commands.test.ts`. A test directly in
  `src/` runs on every change to this package, so keep each one fast. *(advice)*
- Tests that need the real stack are `*.stack.test.ts` and run with `pnpm test:stack`. *(advice)*
