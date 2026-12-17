# Dipper

Dipper is a BI tool for small brands with no data team: dashboards and a chat agent on the brand's
own data. A brand's metrics live in a Cube model, its tables in dbt, and everything it publishes
in its own git repo as YAML and Markdown. [Pipelines](https://github.com/ask-dipper/pipelines)
loads the raw data and stages it; Dipper builds everything on top and can drive Pipelines' loads,
schedules, and checks through Dagster.

Open the web app on a laptop or desktop. Phones show a [notice](concept/interface.md#shared-states)
instead of the workspace. You can still connect and use Dipper in Claude or ChatGPT on a phone.

This page is the map. The rules for changing code are in [AGENTS.md](AGENTS.md), and the design is
in the spec, [CONCEPT.md](CONCEPT.md). [ARCHITECTURE.md](ARCHITECTURE.md) draws how the parts connect and
how the main flows run.

Follow the [public roadmap](https://github.com/orgs/ask-dipper/projects/1/views/1)
or [pick up a developer task](CONTRIBUTING.md).

## How the pieces fit

Every action in Dipper is a **command**, such as `query.run` or `load.start`. There is one list of
them, in `packages/core`, and every way in runs the same list:

```text
 web app (packages/ui, packages/server)   dipper CLI (packages/cli)   chat agent (packages/agent)   Claude/ChatGPT (packages/mcp-server)
            \                     |                            |                              /
             +-------------------- commands: packages/core/src/registry.ts ------------------+
                                   role check, input check, then the command's code
                                                      |
   client repo (git)    Cube (metrics)    sandbox (packages/data-core)    Dagster (Pipelines: loads, dbt, checks)
```

- **Commands** check who is calling and what they sent, then read or write. So a rule added to a
  command holds on the web, in the CLI, in chat, and over MCP at once.
- **Changes are drafts first.** Editing an app, a metric, a cube, a dbt model, or a pipe makes a
  draft; publishing commits it to the client repo.
- **The client repo** holds `access.yaml` (people and roles), `apps/`, `hubs/`, `model/` (Cube),
  `transform/` (dbt), and `pipes/`. Acme in [fixtures/client](fixtures/client/context.md) is a
  complete made-up example.

## Where things live

| Folder                | What it is                                                                            | Guide                                                    |
| --------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `packages/core`       | Every command and the shared TypeScript: access, drafts, Cube, dbt, Dagster, git      | [AGENTS.md](packages/core/AGENTS.md)                     |
| `packages/ui`         | The web app's client: React and Vite                                                  | [AGENTS.md](packages/ui/AGENTS.md)                       |
| `packages/server`     | The web server: serves the client, runs commands, hosts chat and external MCP         | [AGENTS.md](packages/server/AGENTS.md)                   |
| `packages/contracts`  | Browser-safe app files, edits, dataset dependencies, and query and calendar schemas | [AGENTS.md](packages/contracts/AGENTS.md)                |
| `packages/charts`     | Browser-only chart primitives: line, bar, scatter, axes, and tooltips                 | [AGENTS.md](packages/charts/AGENTS.md)                   |
| `packages/agent`      | The in-app chat agent on Pi Durable: its prompt, tools, and phrases                    | [AGENTS.md](packages/agent/AGENTS.md)                    |
| `packages/cli`        | The `dipper` command                                                                  | [AGENTS.md](packages/cli/AGENTS.md)                      |
| `packages/mcp-server` | External MCP, so Claude or ChatGPT can use Dipper                                     | [AGENTS.md](packages/mcp-server/AGENTS.md)               |
| `packages/data-core`  | Python: the statistics methods and the sandbox code runs in                           | [AGENTS.md](packages/data-core/AGENTS.md)                |
| `fixtures/`           | Acme, the made-up client every test and the local stack use, and the agent evals      | [AGENTS.md](fixtures/AGENTS.md)                          |
| `stack/`              | Scripts and Compose files for the local stack and the end-to-end check                | [AGENTS.md](stack/AGENTS.md) |
| `scripts/`            | Repo checks, evals, the end-to-end check, and helpers such as `client:new`            | [AGENTS.md](scripts/AGENTS.md) |
| `docs/`               | The guide for people who use Dipper, which the agent reads too, and the conventions   | [AGENTS.md](docs/AGENTS.md) |
| `concept/`            | The spec, one file per area                                                           | [CONCEPT.md](CONCEPT.md)                                 |
| `prototypes/`         | Throwaway spikes, outside every check                                                 |                                                          |

## Run it

You need Node 24, the pnpm version in `package.json`, uv, and Docker.
`pnpm install` also installs the pinned Bun runtime for TypeScript tests.

```sh
pnpm install
pnpm stack     # load Acme, start Cube, Postgres, and Smokescreen, and build the sandbox image
pnpm web       # the web app on http://127.0.0.1:5173 (add --chat or a client name/folder)
pnpm web:chat  # the same, with chat on a real AI model (also takes a client name/folder)
pnpm dipper --as sam@acme.com query.run '{"measures":["orders.count"]}'
```

For faster large CSV downloads, numeric queries, customer statistics, and SQL over many Cube rows,
run `pnpm setup:native` with a stable Rust toolchain in the checkout that runs the server or CLI,
then restart it. This tests and builds the optional Cube reader for your machine. Repeat after
changing the Rust sources or lockfile.
A pinned web release tries this on its first build if Cargo is installed. Dipper uses
TypeScript when the matching library is absent or a page needs special handling.

### Try Acme’s promotion plan

Run `pnpm demo` for the interactive demo, or `pnpm demo --chat` to use a real model too.
For invited guests, see the [hosted demo handoff](docs/hosted-demo.md). Do not expose the local demo.
The demo adds a shared spreadsheet and 30 Context notes to local Acme, not to client stacks.
Run it again to add missing examples without resetting the plan or renewing expired notes.
Archived dashboards are skipped. Use `pnpm demo --reset` only to replace Acme’s local repo and
discard the Promotion plan draft. It keeps the Context library and other drafts.

1. As **Maya**, open **Weekly sales**. Select **web** and the last complete week. In **Context**,
   search for **Before a web promotion** to see what to check before using that week as a baseline.
2. Open [Promotion plan](http://127.0.0.1:5173/apps/promotion-plan?as=maya@acme.com).
   The read-only **Actuals** tab gets the same order count from the warehouse. The **Plan** tab
   assumes 10% growth and 15% spare packing capacity. Search Context for **packing** to see why
   store orders don’t count.
3. Change **Plan B3** to **25%**. With chat, select B3 and ask “Set growth to 25% and explain how
   many orders need extra help.” Review the change to **Orders over capacity**. In a separate
   browser, [open as Sam](http://127.0.0.1:5173/apps/promotion-plan?as=sam@acme.com) to see the
   published 10% assumption. Discard the draft as Maya to repeat the demo, or publish and reload
   as Sam to see the new plan.

### Explore Acme’s Context

[Open Context as Maya](http://127.0.0.1:5173/context?as=maya@acme.com). The examples cover all
eight note types across apps, individual charts and tables, datasets, all three hubs, two skills,
Personal and the shared library. Try searching for **checkout** to see how the Storefront funnel
checklist, device table and landing page dataset answer different questions.

Then try the verification filters:

- **Verified:** Compare the Sales hub’s reporting convention with the reference on the **By platform**
  dataset in Paid acquisition. The latter needs another check if the dataset changes.
- **Stale:** Find the SoHo stock reserve in Inventory health and the standalone Brooklyn gift-wrap
  note. Both checks have expired. Open the evidence, then try verifying one with a new store update.
- **Disputed:** On the **Retention rate** card in Returns & exchanges, see why a rise in retained
  dollars doesn’t prove that more shoppers chose exchanges.
- **Unverified:** The packing decision in Promotion plan is a scenario, not a confirmed staffing limit.

Compare [Sam’s Context](http://127.0.0.1:5173/context?as=sam@acme.com) with Maya’s. Sam can
read 26 of the 30 examples. The Finance instruction on Margins and Maya’s three personal
preferences are hidden from Sam.

For a separate demo of **Data health**, open the failed Shopify products run and choose
**Simulate retry**. The result is local to that visit and does not start a real load.
A stack connected to Dagster shows its own runs instead.

When local chat uses Codex through `DIPPER_PI_AUTH_FILE`, a Developer can click the bolt in the
chat header to turn on **Fast**. It requests priority service for that conversation until turned
off, including after reopening the chat. New conversations start at Standard. Priority may use more
of the Codex allowance. Set `DIPPER_ULTRAFAST=1` to add **Ultrafast** as a third speed on the AI
models OpenAI serves at it; it is off by default, since a Codex plan without Ultrafast answers at
Standard without saying so.

Run `pnpm dipper --help` to find a command by task, `pnpm dipper help app` to browse app commands,
 or `pnpm dipper help app.publish` to see the input for one command. `pnpm dipper help --all`
lists every workspace command the CLI offers. Exact help shows what the command changes, who can
run it, and an example when one is available. Add `--as <email>` to help to filter the catalog by
that person's role and account permissions. An app's own sharing and lock can still prevent a call.
Run `pnpm dipper feedback-review` to read chat ratings and unanswered questions from the stack's database. It takes `--days`, not `--as`.

For a longer command input, use `--input-file query.json` instead of inline JSON. Use
`--input-file -` to read JSON piped from another command. In scripts, add `--json` so workspace
calls write one JSON result even if the arguments, file, or workspace settings are invalid.
A failure exits with status 1. Warnings still go to stderr.

A command that starts a run, such as `load.start` or `draft.check`, takes `--wait`. The CLI then
reads the run every 15 seconds until it ends, prints the result with how each run ended under
`runs`, and exits with status 1 unless every run succeeded. Without `--wait`, it answers at once.

Use `app.edit` with one or more operations to change an app draft. Read back the draft with
`app.draft.get` before publishing its version with `app.publish`.

`pnpm acme:reset` puts Acme's repo in `~/.dipper/acme/repo` back to the fixture. To run against
another client, set `DIPPER_CLIENT_DIR` to its folder; settings come from its own `.env`
([.env.example](.env.example)).

To preload up to three relevant command descriptions on the first chat request, set
`DIPPER_JEV_DISCOVERY=1` alongside `DIPPER_TYPESAFE_API_KEY` and restart the chat server. This
sends TypeSafe the person's opening text and names and summaries of commands they can use.
The key alone already enables [write checks](concept/commands.md); it does not enable discovery.
Check the [privacy requirements](concept/privacy-and-retention.md#agreements) before enabling TypeSafe for a client.

To use Dipper from a coding agent on this machine, such as Claude Code or Cursor, add a stdio MCP
server that runs `pnpm --silent dipper mcp --as dev@acme.com` from this folder. It offers every
command an agent can run, including the data stack's
([concept/external-mcp.md](concept/external-mcp.md#local-mcp)).

The external MCP view builds as a standalone `packages/ui/dist/view.html`. Both `pnpm web` and
`pnpm --filter @dipper/ui build` build it before serving. During development, run
`pnpm --filter @dipper/ui build:mcp` and restart the web server to pick up later changes to the view.

For hosted sign-in, put the web server behind a proxy on the same machine. Set
`DIPPER_PUBLIC_URL` to its HTTPS origin, such as `https://dipper.example`, and
`DIPPER_WEB_URL` to the listener, such as `http://127.0.0.1:5173`. Use HTTP only for loopback.
Both addresses take just a scheme, host and optional port.

The proxy must replace `X-Forwarded-For` with the client's IP address, not pass through or append
to the incoming header. Dipper uses that single address for sign-in limits. Without a trusted
forwarded address it counts by the connecting socket's IP.

### Developer chat on a Mac

For your own development work, use the workspace owner's approved data policy and a Pi
Codex subscription you control. From this checkout on your Mac, run
`pnpm support https://workspace.example.org --as dev@example.org`. This installs a local
Chrome native messaging host for that workspace and writes an unpacked extension. It uses
your existing Pi login. The default model is `gpt-6.2-sol`. Check `pi --list-models` for availability.
Use `--model` to set a different initial model. In the PI tab, choose a model beside the thinking level before sending the first message. The menu shows compatible GPT models from Pi’s Codex catalog with the same image support as the initial model. Your plan may limit access. The browser remembers your choice for new chats on this workspace. Each chat keeps its original model; you can still change its thinking level.

1. In regular Google Chrome, open `chrome://extensions`, turn on Developer mode and choose
   **Load unpacked**. Select the **Dipper Pi** folder printed by the command. Pin Dipper Pi.
2. Sign in normally in the tab it opens. The email must match a developer with admin or support
   access. The Mac and the server both check the email against your signed-in session.
3. Check for **PI** on the extension, then use Ask. Review the native Mac prompt once per
   chat. In that chat, press Enter or click Send in the Ask box to send follow-ups without
   another prompt. Each draft still needs your approval. If the badge is missing or says
   **OFF**, close that tab and click the extension to open a new one. Other tabs still use
   the workspace's usual AI connection.

To upgrade, finish your chat and close the **PI** tab. Run the install command again from
the updated checkout with the same options, reload **Dipper Pi** at `chrome://extensions`,
then open a new tab from the extension. Update the hosted workspace too so it identifies
the active chat for the extension.

Only the extension's tab can reach the local agent. While the extension is active, Chrome
blocks hosted chat requests in that tab, even when Pi stops. The host runs Pi from this
checkout and keeps conversation history in memory until you close the tab. Keep this
checkout and its dependencies available. Closing the tab before disabling or reloading
the extension avoids switching back to hosted chat.

Developer chat uses the same tools, commands, skills and permission cards as Ask.
The server checks your current access on every call and records commands as chat activity.
You can open an app, change your theme, use charts, make drafts and approve changes in Ask.
Features that need another service still need it on the workspace. For example, code and
statistics need an isolated sandbox. Background work never runs on your Pi subscription.

Use it only when the workspace permits sending this data to your personal provider.
OpenAI receives your messages, attached images, conversation, workspace context, visible
skills, app selections and command results. The Mac masks contact details in command
results. A CSV goes to the workspace for use in this conversation. The model receives
the file name, header and a sample of its rows. Images in chat history stay on the Mac.
For a PNG download, the workspace draws only the selected chart and drops its copy after
rendering. Ratings and comments go to the workspace without the conversation text.

Jev is off by default. With the workspace owner's permission, put only your
`DIPPER_TYPESAFE_API_KEY` and `DIPPER_JEV_DISCOVERY=1` in
`~/.config/dipper/support-jev.env` on your Mac with mode `0600`. Add `--jev` to the
install command, then close and reopen the developer tab. The Mac prompt shows the exact
opening text before it and standard command summaries go directly to TypeSafe on your
account. Jev can suggest up to three commands. It cannot approve drafts. A timeout leaves
normal command discovery available. Older workspaces that omit the original typed text
skip Jev. To turn it off, reinstall without `--jev` and reopen the tab.

To uninstall, close the tab, remove Dipper Pi from Chrome, and remove the native host
registration printed by the command and the corresponding local support directory.

### Worktrunk worktrees

Run `wt switch --create <branch>` to create a worktree. Approve the repo hooks when Worktrunk asks.
The setup runs `pnpm install --frozen-lockfile` in the background. If setup fails, run
`wt hook post-start --foreground project:dependencies` from the new worktree to retry and see the
output. This setup does not copy `.env` files or start the shared stack.

`wt merge` runs `pnpm check` before merging. The normal Git commit hook still runs on commits.

## Check it

Before pushing, follow the [public repo safety setup](docs/publish-safely.md).

| Command           | When                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `pnpm test packages/core/src/commands/loads.test.ts` | Run one test file with Bun. Add `-t "name"` to select tests by name |
| `pnpm check-fast` | After any change. Formatting, docs, and the quick checks                                   |
| `pnpm check`      | Lint, types, unused code, and the tests a change since `main` can affect. Only CI runs every test |
| `pnpm test:stack` | After changing `fixtures/client`, `compose.yaml`, `stack/`, or code a stack test covers    |
| `pnpm e2e`        | Runs Dipper and Pipelines together on disposable local DuckLake with synthetic data ([how](docs/end-to-end-check.md)) |
| `pnpm eval:experiment` | Compare agent configurations on Acme ([guide](docs/eval-experiments.md)) |
| `pnpm eval`       | When you want to check the agent's answers ([how](concept/evals.md))                      |
| `pnpm storybook`  | To preview laptop and desktop layouts without the stack                                     |

Use `pnpm test <path>` for focused runs. It starts Bun with file isolation, at most three
workers, and CI mode so a focused test (`.only`) or missing snapshot fails the run. Name a
browser test `*.test.tsx` to give it a fresh happy-dom window. Other unit tests use `*.test.ts`.
Tests run offline in New York time. CI combines three Istanbul reports before checking
coverage, including files the tests never import.

## Read and build the docs

Start with [Welcome to Dipper](docs/guide/welcome.md). After `pnpm install`, run
`pnpm docs:preview` to build and preview the standalone site at the local address it prints.
You don't need a client, a sign-in or a running stack. Run `pnpm docs:build` to
generate just the static files in `packages/ui/docs/dist/`. Each article has an
HTML address. Search runs in the browser.

`pnpm --filter @dipper/ui build` builds the docs too, and the Dipper server serves
them at `/docs`. The Docs link in the avatar menu opens that copy, which matches
the version the client runs. In development, run `pnpm docs:build` once first.

The site and Dipper read the same Markdown files in [docs/guide](docs/guide/).
Write the instructions for a person using Dipper. Put the related command names
in the file's `commands` list, not in the instructions. Add the file name to
`navigation` in [site.tsx](packages/ui/src/docs/site.tsx), then rebuild. All pages,
including those labeled **For developers**, are public on the site. Never put client
information or private setup details there.

In chat, ask “How do I share a dashboard?” or “What can you do?” Dipper uses
[docs.search and docs.get](docs/command-conventions.md#find-a-command-from-a-task)
to find readable articles and check the commands available to you on this connection.

## Read more

- [CONCEPT.md](CONCEPT.md) and [concept/](concept/): the spec. What Dipper does and why.
- [GLOSSARY.md](GLOSSARY.md): the words the spec, the code, and the UI share.
- [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md): who it is for, and how it looks.
- [How Dipper builds a pipeline](docs/guide/how-dipper-builds-a-pipeline.md): from a connected tool to a chart.
- [docs/new-client.md](docs/new-client.md): how to set up and smoke test a new client, step by
  step.
- [docs/release-policy.md](docs/release-policy.md): how each passing push to `main` updates
  `nightly`, how pending [changelog](CHANGELOG.md) entries become a stable release each night,
  and how each client pins and upgrades its Dipper version.
- [Command conventions](docs/command-conventions.md): how to add a command, and three examples
  of finding one from a task.
- [docs/dagster-conventions.md](docs/dagster-conventions.md) and
  [docs/cube-conventions.md](docs/cube-conventions.md): what a Dagster or a Cube model must do
  for Dipper to work with it.

## Dipper and Pipelines

Each repo works on its own. Acme needs no Pipelines checkout and no Dagster. A client that loads
its data with Pipelines points Dipper at that Dagster (`DIPPER_DAGSTER_URL`), and Dipper reads
Pipelines' `contract.json` for the shape of each source. Running Pipelines by hand is in its own
[README](https://github.com/ask-dipper/pipelines#readme).

## License

Copyright 2026 Isaac Lyon.

Dipper is source-available under the [Elastic License 2.0](LICENSE) (`Elastic-2.0`). You can read,
modify, and self-host Dipper for your own business for free. You may not offer Dipper to third
parties as a hosted or managed service (including agency-hosted client instances) without a
commercial license from Isaac Lyon.
