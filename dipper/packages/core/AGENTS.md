# packages/core

Every command, and the TypeScript the other packages share. The repo's [AGENTS.md](../../AGENTS.md)
rules apply here too.

## Where things are

- `src/calls/` defines a command (`defineCommand`) and runs its checks: role, account flags,
  then input. It knows who is calling and nothing of what any command reaches. `src/command.ts` is
  the same over the whole `Context`, everything any command can reach. `src/registry.ts` lists every
  command; a surface runs one only through `runCommand`. `src/surface.ts` holds the rules that
  differ by surface, such as which commands each external MCP profile offers.
  `src/mcp-offer.test.ts` pins those, so a new command goes in one of its lists or on neither
  profile.
- `src/kernel/` keeps work that waits, repeats or changes something: who asked, who agreed, and how
  it ended ([concept/work.md](../../concept/work.md)). It is given its tasks and names none, and
  imports only `db/`. `src/tasks/open.ts` opens it over a client's people. *(check:
  `src/kernel/imports.test.ts`)*
- `src/` imports one way, in the layers `layers.ts` lists. Put a new area in its layer there, and
  take the command machinery from `calls/`. Only the user adds an exception. *(check:
  `scripts/checks/layers.ts`)*
- `src/commands/<group>.ts` holds the commands of one group, such as `loads.ts` for `load.*`. The
  work they call lives in a folder named for the thing it works on: `cube/` reads Cube, `dbt/`,
  `dagster/`, `pipes/`, `sources/`, `drafts/`, `apps/`, `repo/` (git and the repo lock), and so on.
- `model/` is what every edit of the Cube model shares: it reads the model's files (`model.ts`),
  splices their text (`write.ts`), reads access policies (`policy.ts`), checks managed views
  (`view-check.ts`), and has Cube run a change from a draft before it is written
  (`cube-draft.ts`, `publish.ts`). `cubes/`, `metrics/`, and `dimensions/` each plan one kind of
  edit on top of it, and `model/` imports none of them.
- `access/` owns people, groups, invites, and tokens. `events/` reads and edits the
  client's events. Business terms are notes now, and `terms/` only reads the old term files to
  move them there. `geo/` holds the place cubes a new client starts with. `home/` owns pins,
  metric tiles, and their mirror.
- `notes/` keeps the notes a workspace publishes, and only ever adds to them.
  `commands/note-access.ts` decides who reads which version. A Home note is part of `home/`.
- `home/steps.ts` holds the first steps that Home and Help show, and the news that Help and
  Inbox show. A pull request that
  adds something people would want to try adds a dated entry to `NEWS` there.
- `ai/` holds the AI providers and models an admin sets: `settings-file.ts` (what
  `dipper.config.yaml` says of them), `keys.ts` (keys at rest), `catalog.ts` (a provider's own list
  of models), and `guarded-fetch.ts`, which every request to an address an admin can set goes
  through. `ai-presets.ts` lists the providers Dipper comes with. `usage/` counts spend and checks
  the limits, and `ai-calls/` makes the metered model calls outside a conversation.
- `client-config/` reads `dipper.config.yaml` (`file.ts`) and edits it, refusing a change that
  wouldn't load (`edit.ts`). `settings/` holds the changes to each setting, the AI models and
  spending limits among them.
- `loads/` defines the load, run, history, drop, check, and lookup ports. `dagster/` holds their
  adapters, and the port for reading Dagster itself (`reads.ts`).
- `db/` opens Postgres and DuckDB. `tables/` holds the stack's Postgres tables: every numbered
  change to them (`changes.ts`), and what applies the ones a database lacks (`update.ts`).
- `chat/` holds attachments, mentions, and text shared with the agent. `feedback/` holds ratings,
  review, and issue filing. `privacy/` masks sensitive text, `schema/` explains union errors,
  and `web/` holds page addresses and the web reader. `typesafe/` is the client for TypeSafe's
  decision model, and `auto-allow.ts` says which commands the chat may run unasked on its yes.
- `native/` finds the optional Rust library (`file.ts`), whose sources are in the package's own
  `native/`, and gets it for `pnpm setup:native` (`setup.ts`, `download.ts`). Every caller keeps a
  TypeScript way to do the same work.
- Four small helpers serve several subsystems from the root. `kept.ts` checks for a configured
  store, `listed.ts` formats lists in sentences, `json.ts` reads JSON and values of no known shape,
  and `upstream.ts` handles timeouts and failures for service clients.
- `failure-words.ts` says each failure anyone can meet twice, exactly and in everyday words. Throw
  one with `new CommandError(code, said("name"))`, and `surface.ts` picks which a person reads.
  Give a new failure an entry there when someone who isn't a developer can see it.
- SQL that Dipper writes for the warehouse puts a name in with `quotedName` and a value in with
  `textLiteral` from `warehouse/sql-text.ts`, never with its own `replaceAll`. A scheduler asks
  `schedule/cron.ts` whether a schedule can be read (`readableCron`) and from when its times are
  due (`dueSince`). Whether a run ended is `runEnded` in `loads/waiting.ts`, and whether a history
  load is still going is `historyGoing` in `loads/history.ts`.
- Work Dipper starts by itself is a pass in `passes/work.ts`, named in `schedule/passes.ts`.
  `passes/open.ts` runs each under a lease and records it, for the web server's timers and for
  `schedule.run` alike.
- `src/index.ts` is what Node packages import. `src/browser.ts` is what browser code imports: only
  schemas, types, and pure functions that reach no Node module.
- App file and edit schemas come from `@dipper/contracts`. `apps/` owns their execution,
  permissions, drafts, and reads.
- What a page works out over an app's rows lives here, so the page and `app.check` share one copy:
  `apps/charts/` (series, stacks, reference lines, trendlines), `apps/check-figures.ts`, and
  `apps/drawn-tree.ts` for driver trees. `hubs/app-inputs.ts` gives a command the inputs an app has
  in a hub, and `library/` scores names for search and `discover`.
- `src/config.ts` is the one place that reads environment variables.
- `src/skills/built-in/` holds the skills every client gets. `src/guide/pages.ts` reads
  `docs/guide/` in `dipper/`.

## Adding or changing a command

- Write it with `defineCommand` in `src/commands/`, give it a role and a TypeBox input, and add it
  to `commands` in `src/registry.ts`. The CLI, web, chat, and MCP pick it up from there.
- Every command runs from the CLI, and anything a page shows that it worked out comes from a command
  too. A refusal names the command that helps, never a file to edit or the web app. `pnpm check:cli`
  enforces this ([command conventions](../../docs/command-conventions.md#everything-is-a-command)).
- Name it `<group>.<verb>`. A group the agent's command sets don't name is listed in every chat
  prompt, so add new groups to a set in `packages/agent/src/sections/sets.ts`.
- `dipper --help` prints its description, and the agent's command list shows the first sentence.
  Write it for a person, in plain words.
- Throw `CommandError` with a code for a failure the caller should see; anything else is a bug.
- A change to the client repo takes the repo lock (`src/repo/lock.ts`). Changes to apps, the
  model, dbt, and pipes go through a draft first
  ([edit lifecycle](../../concept/edit-lifecycle.md)).
- A new kind of versioned draft never gets its own get, list, check, preview, publish, or discard
  commands: make its kind with `keptKind` in `src/commands/model-drafts.ts`, give it its `check`,
  `preview`, and `publish` steps, and add it to `KINDS` in `src/commands/draft.ts`, which serves
  `draft.get`, `draft.list`, `draft.check`, `draft.check.get`, `draft.preview`, `draft.publish`,
  and `draft.discard`. An app's draft
  changes only through `app.edit`, which takes one op or a batch.
- If a guide page in `docs/guide/` uses the command, list it in that page's `commands`.
- A change to a command's role, effects, or input or output schema changes its fingerprint in
  `command-shapes.json`. Run `pnpm check:changelog --write` and add an entry to `changes/`
  ([docs/release-policy.md](../../docs/release-policy.md)); `pnpm check` refuses one without the
  other.

## Tests

- `src/test/client-repo.ts` makes a copy of Acme in a temporary folder (`fixtureRepo`,
  `contextIn`). `src/test/` holds fakes for Cube and helpers; `src/dagster/fake.ts` stands in for
  Dagster with queued replies.
- Tests that need the real stack are `*.stack.test.ts` and run with `pnpm test:stack`.
- `src/test/contract.ts` checks Dipper against a Dipper Connectors contract, and `src/test/released-contracts.ts`
  finds the released ones. Their test needs the `connectors-v*` and historical `pipelines-v*` tags.
- Run one file with `pnpm test packages/core/src/commands/loads.test.ts`.
