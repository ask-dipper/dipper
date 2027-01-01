# packages/agent

Dipper's in-app chat agent, on Pi Durable. It is the only package that imports Pi, and nothing it
exports names a Pi type, so Pi can be swapped without touching the rest. The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too. The design is
[concept/agent-runtime.md](../../concept/agent-runtime.md) and [concept/chat.md](../../concept/chat.md).

## Where things are

`src/` holds the package's entry points at its top and one folder per part.

- `index.ts` opens the agent for the web server, `browser.ts` is what a browser may import, and
  `types.ts` the public types. `agent.ts` is the harness and storage, `extension.ts` installs
  everything Dipper adds to Pi, `runtime.ts` is what hooks and tools reach, and `setup.ts` says
  where conversations are kept and how AI models are reached.
- `conversations/` keeps a conversation: its documents (`docs.ts`), what the person sends
  (`messages.ts`, with what is kept beside each in `message-entry.ts`), questions, the speed,
  skills, and the runs it follows (`followed-runs.ts`). `followed-entry-data.ts` and
  `routine-entry-data.ts` say what the entries `follow/` and `routines/` write hold.
  `chat/history.ts` and `chat/events.ts` assemble what the browser reads.
- `sections/` is the prompt, in cache order: `rules.ts` holds Dipper's own instructions, routed to
  command sets, and `sets.ts` lists the command sets, by command group, that the command sections
  are built from. `tool-guidance.ts` says when to use the typed tools. `index.ts` orders the
  sections so what changes least comes first.
- `tools/` holds the tools. `commands.ts` gives the core typed tools (`discover`, `context_search`, `context_get`, `query_run`, `code_run`) plus one generic runner (`run_command`, with native batching in `run-batch.ts`) for every other command; `ask` and `plan` are not commands. In Auto, `run-together.ts` runs batched changes without the question when each was clearly asked for.
- `content/` is what every other folder may read: Pi's text blocks (`blocks.ts`), the tools' names
  (`command-names.ts`), the label each result gets (`result-label.ts`), and Dipper's notes. It
  imports no other folder.
- `command-runtime/` executes registry calls for tools, hooks, and whatever else runs a command.
- `hooks/` runs around tool calls: `writes.ts` asks the person before a write or an external
  command, worded by `wordings.ts`; `auto-allow.ts` skips that question as the conversation's approval
  mode says (`conversations/approval-mode.ts`): never in Manual; in Auto, for the writes core lets run
  unasked (`mayAutoAllow`) and no others, when `judge.ts`, on TypeSafe's Jev, says the person's own messages asked for the call,
  reading only what `judged-context.ts` gives it; `run-limits.ts` caps a run; `web-hosts.ts` checks which pages
  `web.read` may open.
- `plans/` checks a plan's steps against the runs they stand for.
- `follow/` reads the runs the agent started, every 15 seconds, and tells the conversation when
  one ends (concept/chat.md#a-followed-run).
- `attachments/` holds what a message carries: pasted images, CSV files, and a chart's bar.
- `models/` holds the AI settings an admin changes while the agent runs: `live-settings.ts` reads
  them, `providers.ts` puts keys and addresses on pi-ai's providers, `router.ts` picks the
  fast or the regular model for a conversation's first message, `keep-model.ts` moves a
  conversation off a model that is gone, and `catalog.ts` answers the `ai.*` commands.
- `usage/` records AI model spend against the month's limits, the workspace's and each person's,
  and traces each run.
- `test/` runs the agent on pi-ai's faux AI model (`fixtures.ts`); `scripted.ts` is the same,
  served to other packages' tests as `@dipper/agent/testing`.

## Rules

- The agent runs commands as the person, through `runCommand`, so role checks, groups, and
  personal-data masking hold. Never give it a way around the registry.
- Keep each prompt section stable: a section that changes every turn breaks the AI model
  provider's prompt cache. Things that change often, such as the page and the clock, go last.
- Write what the agent says to people in plain words; `packages/wording` holds how it writes at
  each level (`chatWords`).

## Tests

- `src/test/fixtures.ts` runs the agent on pi-ai's faux AI model, which plays a script of
  replies, over a copy of Acme and a fake Cube.
- A unit test sits beside its module. Chat behaviour tests are in `src/chat/`, named for what
  they cover, such as `retry.test.ts`.
