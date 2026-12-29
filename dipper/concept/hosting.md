# Clients and hosting

- **One isolated stack per client:** app server (UI, API, external MCP, Pi Durable with SQLite), Cube, Postgres for sign-ins, and Smokescreen, the outbound proxy that `web.read` and calls to outside [MCP servers](mcp-servers.md) send every request through. [Code runs](sandbox.md) and [functions](functions.md#a-run) each start a container of their own from one image, and end it when they finish.
- **Publish before hosting.** Until a stack is hosted, Publish commits in the local client repo as the person and doesn't push ([edit lifecycle](edit-lifecycle.md)).
- **Auth:** Google and email magic links from day one, through Better Auth. Only people listed in `access.yaml` can sign in, and a stranger who asks for a link gets the same reply as anyone, so the page never shows who is listed. A link works once, for 5 minutes, and a person gets at most 5 an hour.
  - Its OAuth 2.1 provider plugin, with the `@better-auth/mcp` and `@better-auth/cimd` packages, makes Dipper the sign-in server for [external MCP](external-mcp.md) under the 2026-07-28 MCP spec. The UI, Claude, and ChatGPT share one identity and one set of roles and groups ([access](access.md)).
  - On phones the web app shows a [notice](interface.md#shared-states) instead of the workspace. Sign-in and consent for an external MCP client still work. This is a display choice, not an access rule.
  - People's accounts and sessions live in the stack's Postgres. Magic-link emails go out through Postmark.
  - On a developer's own machine, the "viewing as" picker stands in for sign-in. A picked person runs read and write commands, with their role, groups, and Lock applied as for anyone. The picker is on only when the server listens on this machine with no public address, so a hosted stack always needs sign-in ([commands](commands.md)). It uses the stack's Postgres as a signed-in Dipper does.
- **Usage records:** AI model cost is recorded per person and checked against the client's monthly caps, the workspace's and each person's ([models and usage](models-and-usage.md)). Each source also records its rows.
- **AI keys:** the ones admins enter are in the [keychain](connections.md#the-keychain) in the stack's Postgres, encrypted with a key made from its sign-in secret, so changing that secret means entering them again ([keys](privacy-and-retention.md#keys)). Entering one needs no restart. A key can also be set in the stack's `.env`, which does. That one is the host's alone. A host who pays for a client's AI sets `DIPPER_AI_HOST_LIMIT` with it. Unset, the server warns as it starts ([caps](models-and-usage.md#caps)).
- **An optional external Dagster has no sign-in on its API,** so its address stays on the stack's own network, where only the app server reaches it. Dipper's role check decides who starts a load ([data stack](data-stack.md#loading)).
- **Errors, logs, and traces** go to the container's output through the app server's structured log, and a backend can be added later as one more destination. `/healthz` and `/mcp/healthz` answer anyone, for any uptime checker, and the alert scheduler logs that it is running. No prompts, answers, or customer data are logged ([logs and measurement](measurement.md)).

## The CLI and the web server

Everything Dipper does is a [command](commands.md), and the CLI runs all of them. Some need what only the running web server holds: a routine started now, a written summary, an invite email, a person's tokens, and Home's saved numbers. The server gives every call it answers the same of these, whether it came from the web app, the CLI, the chat, or `/mcp`.

- **On the server's own machine,** whoever runs the CLI there can already read the stack's settings, so it names the person with `--as`, as an operator. To reach the web server it signs a credential for that person with the stack's sign-in secret. The credential works for 60 seconds, for commands alone, and not on `/mcp`, and the person must be in `access.yaml`.
- **From another computer,** the person [signs the CLI in](#signing-in-from-the-cli) and acts as themselves.
- **Where nobody signs in,** on a developer's own machine with the "viewing as" picker, the CLI names the person as the picker does.
- **Without the web server** the CLI runs a command itself, and one that needs the server says so: that it isn't running, not that email or a database is missing.

### Signing in from the CLI

`dipper login` signs the CLI on any computer in to a hosted Dipper as the person, so they, or an agent on their machine, work on it from there.

- **How.** The CLI asks for a code and shows it with a link to `/connect/device`. The person opens the link where they are signed in, checks that the page shows the same code, sees the computer's name and whether the CLI only reads, and allows it or not. This is OAuth's device authorization ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)), through Better Auth. A code works once, for 10 minutes, and only for the first person who opens it.
- **What it can do.** What the person can, with their role, groups, and Lock applied to each command, as in the app. After `dipper login --read-only` it reads and never changes anything. The server keeps that with the sign-in, so nothing the CLI sends raises it.
- **Where it works.** For commands, downloads, custom apps, and [`/mcp`](external-mcp.md), where a developer gets the developer profile. Never for the sign-in pages' own requests, so it can't allow another CLI or connect an app, and not for the chat's page.
- **How long.** Until 7 days pass without using it, or `dipper logout`. Taking the person off `access.yaml` ends it at once, along with a sign-in they allowed that the CLI hasn't collected.

## Work that starts by itself

Nothing outside Dipper wakes it, so the app server makes a pass over each kind of scheduled work on a timer. A pass does only what is due.

| Pass | How often | What it does |
|---|---|---|
| `checks` | Each minute | Runs the routines' [checks](alerts.md#schedule) that are due |
| `routines` | Each minute | Starts the [routines](routines.md#schedule-and-guardrails) that are due |
| `summaries` | Each minute | Writes the dynamic summaries that are due |
| `home_mirror` | Each minute | Reads [Home's tiles](interface.md#home-mirror) again when `home.refresh` says to |
| `trim_builds` | Each minute | Starts the reporting build a finished [history trim](privacy-and-retention.md#trimmed-source-history) needs |
| `usage_rollup` | Hourly, with work once a UTC day | Totals the day's [usage](measurement.md#usage-events) and deletes named events past 90 days |
| `retention` | Each minute | Deletes finished work, such as routine runs and checks, past their [time](privacy-and-retention.md#retention), with or without an AI model |
| `work` | Each minute | Does [work](work.md) that is due and that the app server, which looks each second, has missed |
| `news` | Hourly | Sends what a release added to the [Inbox](inbox.md#reading-and-answering) of each person who can use it, once |
| `gaps` | Each minute | Tells the workspace's developers, in their [Inboxes](inbox.md#reading-and-answering), of data people asked chat for that is [missing](chat.md#feedback) |

- **Every pass is a command.** `schedule.run` makes one now, and `schedule.status` says when each last started, ended, did something, and failed, when it is next due, and whether it is late. Both are for developers and admins. An error shows by its kind, since its words may hold a person's data.
- **Never twice at once.** A pass holds a lease in the stack's Postgres, which every process respects. What it starts, such as a routine's run, is kept as [work](work.md), which no two processes do at once. A process that dies loses its lease within two minutes.
- **Without the app server,** the CLI makes the passes that need nothing only it has: `summaries` needs its agent, and `home_mirror` the mirror file it opens. The commands say so. `routines` starts only those [without AI](routines.md#a-routine-without-ai). Alerts email from any process, since each has the stack's email settings.
- **While chat is [off](models-and-usage.md#turning-chat-off),** `summaries` starts nothing and records nothing, `schedule.run` refuses it, and `schedule.status` says why instead of calling it late. `routines` starts only those without AI, and records nothing for the rest, which stay due. The other passes go on.
- **Nobody's call.** A pass acts as each routine's or app's owner, and is [recorded](measurement.md#usage-events) as Dipper's own work.

The same goes for setting the stack up. `stack.migrate` makes or updates the tables Dipper keeps in Postgres, before any app server has started or after an upgrade. The app server does it too as it starts, and also makes the sign-in tables, which stay with it. `stack.config` lists the optional features with whether each is set up and which settings do it, never a value.

## Repos

Dipper's own code lives in one repo, a pnpm and uv workspace. A change to a command's schema then reaches the TypeScript, the Python, and client zero's data in one commit. Acme's folder, `fixtures/client`, holds its dbt models and Cube model like any client repo ([starter kit](client-zero.md#starter-kit)). Client repos stay separate.

```
dipper/          this repo
  packages/core        TS: commands and shared code
  packages/cli         TS: the dipper command
  packages/ui, packages/server, packages/mcp-server
                       TS: the surfaces
  packages/data-core   Python: the functions Dipper ships and the sandbox
  fixtures/client      Acme, the made-up client, laid out like a client repo
acme-dipper/     one repo per client
  dipper.config.yaml
  access.yaml    people, roles, groups
  client.yaml    Dipper Connectors' settings: sources, schedules, warehouse (a client Dipper Connectors loads)
  toolkit.env    the Dipper Connectors version the client pins
  dipper.env     the Dipper version the client pins
  AGENTS.md
  transform/     dbt project: marts over Dipper Connectors staging
  cube.js        Cube's configuration: the warehouse it attaches and how it reads groups
  model/         Cube: cubes/, dimensions.yml
  terms.yml      business terms with no data yet
  apps/<id>/     app.yaml, *.md
  hubs/          <id>.yaml
  themes/        <name>.yaml, fonts/, logos/
  colors.yaml
```

When the repo has a Dipper Connectors `client.yaml`, set the reporting time zone once, in its
`reporting_time_zone` field. Dipper reads it there and rejects a `timezone` entry in
`dipper.config.yaml`. A standalone repo such as Acme has no `client.yaml`, so it sets `timezone`
in `dipper.config.yaml` instead.

Every key below is read with `settings.list` and changed with `settings.set` ([settings](settings.md#every-setting-is-a-command)).

```yaml
# acme-dipper/dipper.config.yaml
timezone: America/New_York
week_start: monday                                   # the first day of a week in dates and charts
# A server --thinking override takes precedence for new chats; neither setting raises the usage ceiling.
models: { primary: fireworks/deepseek-<version>, fallback: anthropic/claude-<version>, thinking: high }
# ai_providers: other addresses and other providers, never a key (concept/models-and-usage.md#providers-and-keys)
usage: { fair_use: 50, ceiling: 150, per_person: 20 }   # AI model cost in USD per month; an admin sets the limits in Settings
theme: ./themes/acme.yaml
home:
  metrics: [sales.net_revenue, orders.count]         # Home's default number tiles, up to eight
  refresh: "0 6 * * *"                               # when the Home mirror reads its tiles again; unset, 00:05 (concept/interface.md#home-mirror)
alerts: { quiet: { start: "22:00", end: "06:00" } } # hours when no alert's check runs, and optionally failures (concept/alerts.md)
connection_names: { veracore.east: East Warehouse }  # what people call a source's connections (concept/connectors.md#naming-a-connection)
skills: { off: [set-up-dipper] }  # built-in skills this client doesn't want (concept/skills.md)
dbt_layers:                     # folders under the dbt model path for each layer; a layer left out keeps its own name (concept/interface.md#data-page)
  staging: [staging]
  intermediate: [intermediate]
  marts: [marts, reporting]
```

## Local stack

A developer runs a client's stack on their own machine with `pnpm stack`, from Dipper's repo. `DIPPER_CLIENT_DIR` names the client's folder, laid out as above and its own git repo; unset, the client is Acme.

- Each client's stack runs beside Acme's and every other client's, so restarting Acme's for its tests leaves the others running. It has its own containers and Postgres, on Acme's ports plus the offset in its `.env`, `DIPPER_PORT_OFFSET`: Cube on 4000 plus the offset. Its Postgres keeps its sign-ins, usage, and pins.
- Cube mounts the folder's `cube.js` and `model/`, and the `cube-drafts` folder of the client's data folder, where Dipper writes a draft for Cube to run ([metrics](metrics.md#adding-a-metric)). Acme's Cube reads its model from Acme's own repo in `~/.dipper/acme/repo`, where Dipper commits. `pnpm dipper`, `pnpm web`, `pnpm agent:ask`, and `pnpm tunnel` read and commit in the folder in place. Nothing copies, resets, or writes it.
- The client's secrets and warehouse settings live in a plain `.env` in its folder, which its git repo ignores and agents never read: Cube's settings, such as `CUBEJS_API_SECRET`, `CUBEJS_DB_TYPE`, and the warehouse login, and any of Dipper's in `.env.example`. Dipper signs Cube requests with the same secret.
- `pnpm tunnel` serves the running local stack and `/mcp` on the internet through Tailscale Funnel until it is stopped, so a developer can sign in and connect Claude or ChatGPT to it as themselves. It refuses to start without sign-in, turns the "viewing as" picker off, and for Acme needs the developer's own email in the repo's `access.yaml`.
- Each client's drafts and conversations live in its own data folder, `~/.dipper/clients/<folder name>`.
- A client's lake can come from another stack on the same machine, such as Dipper Connectors' with DuckLake. The client's `.env` names that stack's Docker volume of data files and its network, and the catalog's read-only login. Cube mounts the files read-only and reads the catalog through that login, so Dipper needs nothing from the other stack but what any DuckLake offers, and neither stack needs the other to run.
- Acme needs no `.env`: its local-only settings and its lake in `~/.dipper/acme` come from `stack/acme.compose.yaml`, and only Acme's stack loads the lake and copies its repo ([client zero](client-zero.md#client-zero)).
