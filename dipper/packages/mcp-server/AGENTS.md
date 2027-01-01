# packages/mcp-server

External MCP: how Claude, ChatGPT, and other MCP hosts use Dipper. The web server mounts it at
`/mcp`. The repo's [AGENTS.md](../../AGENTS.md) rules apply here too. The design is
[concept/external-mcp.md](../../concept/external-mcp.md).

- `src/handler.ts` is the `/mcp` endpoint. The web server decides who each request acts as: the
  person an app signed in as, or `?as=` on this machine.
- `src/tools.ts` lists a small fixed set of tools. Each runs its command as the caller through
  `runCommand`, so roles and groups hold. Which commands each profile offers, and whether a caller
  may write, is decided in `packages/core/src/surface.ts`, not here. `src/server.ts` puts anyone who
  isn't a developer or the support account on the analyst profile.
- `src/stdio.ts` is the local MCP that `dipper mcp` starts: the same tools over stdio, as the
  person `--as` names, on the developer profile unless told otherwise. `/mcp` serves the
  analyst profile, and the developer one to a developer whose app was granted the `developer`
  scope or who signed in with `dipper login`. Which commands each profile offers is pinned in
  `packages/core/src/mcp-offer.test.ts`.
- `src/prompts.ts` turns each skill the person may run into an MCP prompt.
  `src/instructions.ts` sends the server's instructions: Dipper's rules, how technical to be
  with the person, the company documents that are always included,
  marked as people's words, then an index of commands, last because hosts cut long text off.
- `src/mcp-harness.ts` starts the handler for tests. Try it against a real host with `pnpm web`
  and `pnpm tunnel`.
