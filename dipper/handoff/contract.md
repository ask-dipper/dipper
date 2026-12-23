# Everything is a command, and the CLI works remotely: shared contract

The owner's decision (this agrees the design change, so update concept/ and docs for your area): literally everything
Dipper does is reachable from the `dipper` CLI, a check enforces it, and the CLI works remotely, so a person or an agent
on their laptop can work on a hosted Dipper. Spec lines that say something is chat-only, web-only or "not on the CLI" are
superseded. Rules that protect people stay: roles, groups, confirmation in chat, no secret through an AI model.

Findings by number: [audit-index.md](audit-index.md).

## Architecture

1. One door. Anything that reads or changes workspace state is a registry command run by runCommand (or downloadDataset).
   HTTP routes are transport only: they parse, call runCommand, and send. Timers call the same commands or core functions a command exposes.
2. Services. Work that needs the web server's process (agent, sign-in, mirror, bundler, email) reaches a command through an
   optional port on core's Context, like `routineRunner`. The web server fills every port for web, cli-over-HTTP, chat and /mcp
   calls alike, from ONE function in packages/server/src (`services.ts`, exporting `servicesFor(...)`; owned by area `server`).
   Areas adding a port: add the optional field to Context, pass it in through contextFor's ContextOptions, and fill it at
   server start. Without the port the command answers `not_set_up` and says truthfully that it needs the running web server.
3. Transport. Every CLI command goes to `POST /api/commands/:name` on a server when there is one:
   - Remote: `dipper login <url>` signs in with Better Auth's device-authorization plugin (RFC 8628) + bearer plugin. The person
     approves in the browser at `/connect/device`. The CLI keeps the credential in ~/.config/dipper/credentials.json (0600, dir 0700;
     XDG_CONFIG_HOME respected). `--host <url>` or DIPPER_HOST_URL picks one of several; DIPPER_TOKEN sends a personal token instead (read only).
     With a remote host `--as` is refused: the sign-in names the person.
   - Local: with `--as`, if the stack's own web server answers, forward to it with an operator credential: a short-lived (60 s) token
     signed with the auth secret, naming the email and a purpose of its own so no other signed token can stand in for it.
     On a picker stack (no sign-in) send `?as=`. If no server answers, run in process as today. `--local` forces in process.
   - Request header `x-dipper-client: cli` marks the call for the usage log only and never grants anything.
4. Surface. `{ name: "cli"; via: "process" | "operator" | "signin" | "token"; scope: "read" | "write" }`. A personal token is always read.
   `dipper login --read-only` gives a sign-in that only reads, enforced by the SERVER from something stored with the session, never by the client.
   `offers()` answers true on the CLI for every command. chatOnly/agentsOnly/webSession no longer hide or refuse anything on the CLI
   (via "process", "operator" or a write "signin"); credentials that only read still cannot write.
   A device sign-in can never approve another device sign-in: approval needs a browser cookie session and a same-origin POST.
5. Secrets on the CLI (`source.key.set`, `token.create`): values are read from a hidden prompt, --input-file or stdin; never from an
   argument in help examples, never logged, never in usage events, never offered to an agent surface.
6. Consent. A command that gives lasting unattended permission (routine grants) or handles secrets is `agent: false` and `mcp: false`, so an AI model
   inside Dipper can't grant itself anything. The CLI may run it.

## Enforcement (area `enforce`)
Tests/checks fail when: a command is not offered on the CLI; an Express route is not listed in a typed table as a transport for named
command(s), or as one of a small reasoned set (sign-in, health, static files); browser code calls a path outside that table; server/agent/mcp
code calls a mutating store/core function outside a listed module; core/contracts code exported to the browser is used only by packages/ui
and isn't listed as drawing-only; a setting in the config schemas has no command. Exceptions live in one JSON file with a written reason each,
and the count can only fall, as in suppressions.json. Final target: exceptions only for things with no meaning in a terminal.

## New command names, so areas don't collide
- chat: conversation.list|get|create|send|wait|answer|withdraw|stop|read|remove|set|rate|ratings|answer.get|answer.export, conversation.options, routine.grant.add. Sugar: `dipper ask "<text>"`.
- people: whoami, person.name.set, connection.list|revoke (connected apps), session.list|revoke (browser and CLI sign-ins).
- settings: settings.list|get|set (every key of dipper.config.yaml and the workspace keys of client.yaml), theme.palette.set, source.set, source.table.set, dbt.project.* for macros and project files.
- background: alert.run, schedule.status, schedule.run (one due pass by name), usage.totals, stack.migrate, stack.config (which features are set up; never a value).
- answers: whatever extends existing commands; prefer extending dataset.run / app.check / home.metric.run / discover output or input over new names.
- authoring: app.edit ops (copy a component from another app, insert a metric in a document), app.workbook.edit op for CSV, alert.create preset input, load.history.preview, lineage.get affected.
- ops (local operator subcommands, not registry commands, since they run on the host before a workspace exists): `dipper host <new|restart|check|support|thread|feedback-setup|tunnel|web|stack|backup>` wrapping the existing scripts.

## Working rules for every area
- You are in your own git worktree. First check `git merge-base --is-ancestor 949c6c5d510375594df837bcdb4e68d223b5cd82 HEAD`; if not, `git merge --ff-only 949c6c5d510375594df837bcdb4e68d223b5cd82`. Then `pnpm install --frozen-lockfile`.
- `export PATH=/opt/node24/bin:$PATH`, and unset every DIPPER_* variable in every shell that runs code: this machine's environment holds real credentials. Never print them, never use them.
- Follow the repo's AGENTS.md in each folder you touch: failing test first, no any/assertions, complexity <= 10, no suppressions, no TODOs. New dependencies only if unavoidable; say so.
- Stay in your area. Where you need another area's work, code against this contract and note it. Shared files (registry.ts, command.ts, context.ts, server.ts, commands.ts) get small, additive edits.
- Don't edit CHANGELOG.md: return your entries (with "Upgrade step:") instead. Do edit concept/, docs/, docs/guide for your area, briefly. Commands need help text, an example where useful, a namespace in COMMAND_GROUPS, and an entry in the auto-allow table where that test demands one.
- Never loosen a check. The owner has approved adding the new check and its config; nothing else in check configs.
- Four cores are shared by eight agents: run single test files with `pnpm test <path>`; at the end run `pnpm run check:types`, `check:lint`, `check:imports`, and the tests your change affects. Split long runs.
- Commit in your worktree with the hook on (no --no-verify), in a few clear commits, each message ending with:
  Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01VyQnkxZdz2GZV7yKtazx9A
  Do not push. Never use reset --hard, clean -f, checkout -- . or force. Do not touch other worktrees.
- Report honestly: what is done and tested, what is not, and what you left out. A finished smaller piece beats a broken whole.

# Addendum after the pause (this overrides anything above that conflicts)
- main moved a lot: origin/main is ef2fda9f (PR 842 deduplicated and simplified code and dropped low-value tests; 836 lets admins set AI models, API keys and spending limits in Settings; 839 connects outside MCP servers; 846 custom dashboard components; 845 one document editor; 843 toolkit 7.3.0; 810 UI fixes; 838, 840, 811). Merge origin/main into your worktree (`git merge origin/main`, never rebase), then resolve every conflict by understanding both sides: main's behaviour and its simplifications win, and your feature is re-expressed on top. Never resurrect code or tests main removed on purpose. Read `git log -p 949c6c5..origin/main -- <file>` for files you conflict in.
- Then run pnpm install --frozen-lockfile again.
- Features main added in your area must be CLI-reachable too. Look at them: their commands, flags (chatOnly, agentsOnly, webSession, agent/mcp false), new routes, and browser-only logic.
- Your last commit may be a "wip:" one holding unfinished edits: finish or drop them.
- At most three agents run now, but the machine has 4 cores and 15 GB. Never run two heavy checks at once; stop processes you start (servers, Postgres, type checkers).
