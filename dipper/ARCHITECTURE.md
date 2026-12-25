# How Dipper fits together

Use the diagrams below to see how the parts connect, or [trace a command from its entry point](#trace-a-command-from-its-entry-point)
to follow a call through the source. [README.md](README.md) maps the folders and
[CONCEPT.md](CONCEPT.md) explains the design.

The one idea to hold on to: **every action is a command, and every way in runs the same commands.**
Almost everything below is either a way to reach a command or something a command reads or writes.

## The whole picture

Read it top to bottom: people, the ways in, the one door every call goes through, the work behind
it, and the systems outside Dipper.

```mermaid
flowchart TB
  subgraph people["Who uses Dipper"]
    direction LR
    staff(["Client staff<br/>in a browser"])
    dev(["A developer<br/>at a terminal"])
    host(["Claude or ChatGPT<br/>with Dipper connected"])
  end

  subgraph ways["Ways in: thin adapters, no rules of their own"]
    direction LR
    client["Web client<br/><i>packages/ui/src/client</i><br/>pages, chart tiles, chat panel"]
    charts["Chart primitives<br/><i>packages/charts</i>"]
    server["Web server<br/><i>packages/server/src</i><br/>sign-in, commands, chat, /mcp, timers"]
    agent["Chat agent<br/><i>packages/agent</i><br/>prompt, tools, hooks"]
    mcp["External MCP<br/><i>packages/mcp-server</i><br/>a few fixed tools"]
    cli["dipper CLI<br/><i>packages/cli</i>"]
  end

  subgraph core["packages/core: every command"]
    door{{"registry.ts<br/><i>runCommand or downloadDataset</i>"}}
    gate["What the surface allows, role and account flags,<br/>input schema, personal data masked, usage recorded"]
    subgraph work["The work: one folder per thing"]
      direction LR
      wquery["Ask<br/>query, datasets,<br/>stats, discover"]
      wapps["Show<br/>apps, hubs, home,<br/>themes, exports"]
      wmodel["Define<br/>metrics, cubes,<br/>dimensions, dbt"]
      wdata["Load<br/>sources, pipes,<br/>loads, runs"]
      wpeople["Govern<br/>access, alerts, routines,<br/>skills, usage"]
    end
    drafts[["Drafts<br/>every change waits here until published"]]
  end

  contracts["App files, edits, and dataset contracts<br/><i>packages/contracts</i>"]

  subgraph outside["What commands read and write"]
    direction LR
    repo[("Client repo in git<br/>access.yaml, apps, hubs,<br/>model, transform, pipes")]
    cube["Cube<br/>metrics and joins"]
    dagster["Dagster<br/>runs Dipper Connectors' jobs"]
    box["Sandbox container<br/><i>packages/data-core</i><br/>Python, no network"]
    pg[("Postgres<br/>sign-ins, usage, alerts,<br/>routines, pins, feedback")]
  end

  wh[("Warehouse<br/>DuckLake, MotherDuck<br/>or Snowflake")]
  ai(["AI model"])
  sources(["Shopify, Klaviyo,<br/>ad platforms, sheets"])

  staff --> client --> server
  client --> charts
  dev --> cli
  host --> server
  server --> agent
  server --> mcp
  server --> door
  agent --> door
  mcp --> door
  cli --> door
  cli -- dipper mcp --> mcp
  agent <-.-> ai

  door --> gate --> work
  work --> contracts
  work --> drafts
  drafts -- publish commits --> repo
  work -- reads --> repo
  work -- queries --> cube
  work -- starts jobs by name --> dagster
  work -- runs code --> box
  box -. calls commands back .-> door
  work --> pg

  cube -- reads --> wh
  dagster -- loads and builds --> wh
  sources --> dagster

  classDef person fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class staff,dev,host,ai,sources person
  class client,charts,server,agent,mcp,cli way
  class door,gate door
  class wquery,wapps,wmodel,wdata,wpeople,drafts,contracts work
  class repo,cube,dagster,box,pg,wh out
```

What to notice:

- The **web server** handles browser commands, chat and `/mcp` in one Node process. It can
  answer most reads on [worker threads](packages/server/ARCHITECTURE.md#reads-on-worker-threads) of
  it, which are off by default.
  The **CLI** runs a command through a web server, here or on another machine, or directly, and can serve the same MCP tools over stdio with `dipper mcp`.
- **The web client composes `@dipper/charts` with application data.** The renderer has no
  Dipper package dependencies. The agent, MCP server, and CLI each reach commands through
  `@dipper/core`.
- **Dipper holds no warehouse login.** Rows come only through Cube, and the warehouse changes only
  when Dipper asks Dagster to start a Dipper Connectors job by name.

## One command call

Follow a call to `runCommand` through the checks shared by the web app, CLI, chat and MCP.
The registry rejects unknown names before [usage recording](packages/core/src/usage-record.ts)
so the log never stores arbitrary text as a command name.

```mermaid
flowchart LR
  req(["A call<br/>name, input, person, surface"]) --> known{"A command<br/>by that name?"}
  known -- no --> missing(["Unknown command"])
  known -- yes --> surface{"Does this surface<br/>offer it?<br/><i>surface.ts</i>"}
  surface -- no --> fail(["Failure envelope"])
  surface -- yes --> role{"Role and<br/>account flags?"}
  role -- no --> fail
  role -- yes --> input{"Input matches<br/>the schema?"}
  input -- no --> fail
  input -- yes --> run["The command's code<br/><i>commands/loads.ts and its like</i>"]
  run --> mask["Mask personal data<br/>for this person"]
  mask --> ok(["Result envelope"])
  ok -.-> usage[("Usage event")]
  fail -.-> usage

  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef good fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef bad fill:#fdecec,stroke:#c0392b,color:#5c1a13
  class known,surface,role,input door
  class run,mask,ok good
  class missing,fail bad
```

Each command also carries an `effects` flag: `read`, `write`, or `external`. Reads are safe to run
again. Writes and external calls never replay, and the chat agent asks the person before one.

## A question in chat

The chat agent is one more caller of commands. It runs them as the person who is chatting, so it
can see and do only what that person can.

```mermaid
sequenceDiagram
  autonumber
  actor P as Person
  participant B as Web client
  participant S as Web server
  participant A as Chat agent
  participant M as AI model
  participant C as Commands
  participant Q as Cube

  P->>B: "How did orders do last week?"
  B->>S: send the message
  S->>A: add it to the conversation
  A->>M: prompt, command list, history
  M-->>A: call query.run
  A->>C: runCommand as the person
  C->>Q: governed query
  Q-->>C: rows
  C-->>A: result, personal data masked
  A->>M: the result
  M-->>A: the answer in words
  A-->>S: events as they happen
  S-->>B: stream to the page
  B-->>P: a dataset, a chart, and the answer
```

When the AI model asks for a write instead of a read, the agent's hooks step in before the
command runs:

```mermaid
flowchart LR
  tool(["The AI model asks<br/>for a write"]) --> judge{"Does the conversation's<br/>approval mode let it<br/>run unasked?<br/><i>hooks/auto-allow.ts</i>"}
  judge -- "Approve all, or Auto and<br/>the person clearly asked" --> run["Dipper runs the call it kept,<br/>once, as the person"]
  judge -- "Manual, or not sure" --> ask["Ask the person<br/>'Archive Weekly sales?'"]
  ask -- yes --> run
  ask -- no, or a new message --> none(["Nothing runs"])
  run --> starts{"Did it start<br/>a run in Dagster?"}
  starts -- no --> done(["Result back to the agent"])
  starts -- yes --> follow["Follow the run every 15 seconds<br/>and tell the conversation when it ends<br/><i>follow/</i>"]

  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef good fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef bad fill:#fdecec,stroke:#c0392b,color:#5c1a13
  class judge,starts door
  class run,done,follow good
  class none bad
```

## A change, from draft to git

Nothing a person edits goes straight to the client repo. An app, a metric, a cube, a dbt model,
and a pipe each change in a draft first, and publishing is what commits.

```mermaid
flowchart LR
  edit(["An edit from the page,<br/>the chat, the CLI, or MCP"]) --> draft[["The draft<br/>one shared draft per thing,<br/>with a version"]]
  draft --> check["Check and preview<br/>Cube runs a model change,<br/>Dagster builds a dbt change"]
  check --> review{"The person<br/>publishes?"}
  review -- not yet --> draft
  review -- discard --> gone(["Draft dropped"])
  review -- yes, naming the version they saw --> lock["Take the repo lock"]
  lock --> commit[("Commit to the client repo<br/>as the person")]
  commit --> live(["Everyone sees it"])
  commit --> history["History is git log,<br/>restore puts an old version<br/>back into a draft"]
  history -.-> draft

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  class draft,check,lock,history work
  class commit out
  class review door
```

An app's draft changes through one command, `app.edit`. Every other kind of draft shares one set:
`draft.get`, `draft.check`, `draft.preview`, `draft.publish`, and `draft.discard`.

## Data, from a tool to a chart

[Dipper Connectors](../connectors/README.md) loads and stages source data. The app asks
Dagster to start a named job. Each workspace builds its own models and dashboards on top.

```mermaid
flowchart LR
  subgraph connectors["Dipper Connectors"]
    direction LR
    src(["A tool's API<br/>Shopify, Klaviyo, ads"]) --> load["Load job"] --> raw[("Raw tables")] --> stg[("Staging")]
  end

  subgraph client["The client's repo"]
    direction LR
    dbt["dbt marts<br/><i>transform/</i>"] --> model["Cube model<br/><i>model/</i>"] --> app["Apps and hubs<br/><i>apps/, hubs/</i>"]
  end

  stg --> dbt
  model --> cubesvc["Cube"]
  cubesvc --> query["query.run"]
  query --> chart(["A chart on a page<br/>or an answer in chat"])
  app --> chart

  dipper{{"Dipper commands"}}
  dipper -. "load.start, load.schedule,<br/>run.cancel: through Dagster" .-> load
  dipper -. "reads contract.json" .-> stg
  dipper -. "drafts, then publish" .-> dbt
  dipper -. "drafts, then publish" .-> model
  dipper -. "drafts, then publish" .-> app

  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  class load,raw,stg,src out
  class dbt,model,app,cubesvc,query,chart work
  class dipper door
```

Acme, the made-up client in `fixtures/client`, skips the left box: a generator writes synthetic
staging tables, so every test and the local stack run with no Dipper Connectors and no Dagster.

## Code the agent writes

Some work needs more than one command at a time, such as a forecast or twelve tiles at once. The
agent writes Python, and Dipper runs it in a container that can do nothing but call commands back.
Saved functions, the ones Dipper ships and the ones a brand writes, run the same way
([concept/functions.md](concept/functions.md)).

```mermaid
flowchart LR
  agent(["Chat agent"]) -- code.run --> core["packages/core<br/><i>sandbox/</i>"]
  mcp(["Claude or ChatGPT<br/>over MCP"]) -- "code.read or code.run" --> core
  core -- "starts one container per run" --> box
  subgraph box["Sandbox container: no network, no secrets, 60 seconds"]
    script["The script<br/>pandas, SciPy, DuckDB"] --> mod["dipper module<br/><i>packages/data-core</i>"]
  end
  mod -- "one JSON line out" --> door{{"runCommand<br/>as the person"}}
  door -- "one JSON line back" --> mod
  door --> reads["Reads and draft edits run"]
  door --> held["In chat, writes that would ask are listed<br/>and the agent asks once for the batch.<br/>Over MCP they are refused"]

  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class door door
  class core,reads,held work
  class script,mod out
```

## What runs with nobody asking

The [web server](packages/server/ARCHITECTURE.md#schedules-and-shutdown) starts the stack's
schedules. The [chat agent](packages/agent/src/follow/follower.ts) checks followed runs on its
own timer in the same process.

```mermaid
flowchart LR
  clock(["A timer in the web server"]) --> alerts["Alerts<br/>a person's scheduled checks"]
  clock --> routines["Routines<br/>a person's scheduled prompts"]
  clock --> trim["Reporting builds<br/>after a history trim"]
  clock --> rollup["Nightly usage rollup"]
  clock --> mirror["Home's mirror<br/>fresh tiles for the home page"]
  clock --> followed["Followed runs<br/>read every 15 seconds"]
  routines --> agent["Chat agent"]
  followed --> agent

  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  class alerts,routines,trim,rollup,mirror,followed,agent way
```

## What keeps it honest

The checks are part of the design, since most of this code was written by agents.

```mermaid
flowchart LR
  commit(["git commit"]) --> hook["Commit hook<br/>secret scan, data-file check,<br/>format and lint-fix"]
  hook --> push(["git push"]) --> prepush["Push hook<br/>blocked names, secrets"]
  prepush --> ci["CI on main<br/>every check, and the tests<br/>the push can affect"]
  ci --> nightly["Passing push<br/>update the nightly prerelease"]
  stable["Scheduled or manual run<br/>with pending entries"] --> release["All checks, unit and Python tests<br/>then a numbered release"]

  local(["pnpm check"]) --> kinds["Format, lint, types, unused code, copied code,<br/>import rules, suppressions, docs links, tests"]
  stackt(["pnpm test:stack"]) --> real["Tests against the real local stack<br/>Cube, Postgres, the sandbox image"]
  evals(["pnpm eval"]) --> answers["The agent's answers to checked questions,<br/>on a real AI model"]

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class hook,prepush,ci,nightly,stable,release,kinds,real,answers work
```

## What the maps show

Observations from drawing these pages on 2026-12-05. The sizes below were measured again on
2026-12-20. Each package page has the measured details.

```mermaid
flowchart TB
  subgraph holds["What holds"]
    direction LR
    h1["Shared command registry<br/>every surface calls into registry.ts"]
    h2["Acyclic package imports<br/>charts and contracts have no Dipper dependencies"]
    h3["A real seam<br/>loads/ ports, dagster/ adapters, a fake"]
  end

  subgraph boundaries["Where coordination lives"]
    direction LR
    core["core<br/>model/change-repo.ts checks model views"]
    ui["ui<br/>routes.tsx composes pages and shell"]
    agent["agent<br/>chat/ assembles history and events"]
  end

  core --> repo["repo/ writes files and commits"]
  ui --> primitives["navigation/ and data/ hold shared contracts"]
  agent --> storage["conversations/ stores entries"]
```

- Every surface reaches commands through the registry. Core reads reusable app definitions
  from `@dipper/contracts`, and the browser uses chart primitives from `@dipper/charts`.
- Core's folders import one way, in [layers](packages/core/ARCHITECTURE.md#the-intended-shape) that
  `pnpm check:layers` enforces. The agent's folders have no cycles either.
  The paths in the diagram show where cross-feature coordination now lives. Dependency-cruiser
  catches file-level cycles.
- **The weight is lopsided.** Core and the web client were about 70,000 and 65,000 lines in the
  original audit, and are now about 98,000 and 92,000. The shared packages hold about 6,000 lines
  of chart primitives and 7,800 lines of app and dataset contracts. The CLI and the MCP server are
  about 1,000 each.
- **The web server does a lot in one process.** It serves the browser's commands, the chat agent,
  the `/mcp` endpoint, sign-in, and every timer. That fits one stack per client, and it is the
  piece whose failure takes the most down with it.
- **One spec gap.** [The edit lifecycle](concept/edit-lifecycle.md) keeps app drafts in a Pi
  Durable document. Today a file per draft stands in for that (`packages/core/src/drafts/store.ts`).
- **The docs are accurate.** Every `AGENTS.md` and spec page checked while drawing these matched
  the code, which is why the maps took minutes, not days.

## Where to start reading

### Trace a command from its entry point

Choose the surface that made the call.

- **CLI** — `pnpm dipper` starts in [launch.ts](packages/cli/src/launch.ts), which loads stack
  settings only when needed. [main.ts](packages/cli/src/main.ts) connects the terminal to
  [cli.ts](packages/cli/src/cli.ts). Follow `main` → `runShared` → `runLocal` → `runCall`. A call for
  another machine goes from [shared-main.ts](packages/cli/src/shared-main.ts) to
  [remote/](packages/cli/src/remote/server.ts) and over HTTP. The client people install starts at
  [remote-main.ts](packages/cli/src/remote-main.ts), which the web server bundles in
  [cli-download.ts](packages/server/src/cli-download.ts).
- **Browser** — `post` in [api.ts](packages/ui/src/client/api.ts) sends a command to
  `POST /api/commands/:name`. [commandRoutes](packages/server/src/commands.ts) identifies the
  caller and builds the command context. See the [client](packages/ui/ARCHITECTURE.md) and
  [server](packages/server/ARCHITECTURE.md) maps for the surrounding routes.
- **Chat** — [chat.ts](packages/server/src/chat.ts) handles the request. The
  [agent extension](packages/agent/src/extension.ts) registers [tools](packages/agent/src/tools/commands.ts)
  and [write approvals](packages/agent/src/hooks/writes.ts). Both tool calls and
  [approved changes](packages/agent/src/hooks/allowed.ts) reach
  [ranCommand](packages/agent/src/command-runtime/run.ts). See the [agent map](packages/agent/ARCHITECTURE.md).
- **Dipper Pi** — The same [chat tools](packages/agent/src/extension.ts) run on the Mac.
  [runAs](packages/agent/src/support/context.ts) sends commands through the
  [signed-in browser](scripts/support/relay.ts) to [support.ts](packages/server/src/support.ts).
  The server resolves the session and runs the command on the chat surface.
- **MCP** — Start in [handler.ts](packages/mcp-server/src/handler.ts) for HTTP or
  [stdio.ts](packages/mcp-server/src/stdio.ts) for `dipper mcp`. See [server.ts](packages/mcp-server/src/server.ts)
  for when each reads the person's access, then follow `runAs` in
  [tools.ts](packages/mcp-server/src/tools.ts) to the registry.
- **Sandbox** — Follow [dipper.call](packages/data-core/src/dipper_data_core/sandbox/client.py)
  to `caller` in [code.ts](packages/core/src/commands/code.ts). It holds changes that need
  confirmation until the script finishes and sends other calls to the registry.

In [registry.ts](packages/core/src/registry.ts), `runCommand` looks up the command through
`call`, which applies the [surface rules](packages/core/src/surface.ts). Then `checkedCall` in
[kernel/command.ts](packages/core/src/kernel/command.ts) checks the person's role, account flags and
input.
The [core map](packages/core/ARCHITECTURE.md) shows how the command groups fit together.

**Browser CSV downloads** use `POST /api/downloads/dataset` because a whole CSV can exceed
Node's string limit. Follow `sendDataset` in [commands.ts](packages/server/src/commands.ts)
to `downloadDataset` in the registry. It shares `call` and `checkedCall` with ordinary commands
and streams the [export.dataset](packages/core/src/commands/datasets.ts) result in pieces.

For a complete example, follow `load.start` into [loads.ts](packages/core/src/commands/loads.ts).
To trace a versioned draft through publication, start with the kinds in [draft.ts](packages/core/src/commands/draft.ts) and their
[shared steps](packages/core/src/drafts/kind.ts). [Acme](fixtures/client/context.md) is the
example client in `fixtures/client`.

### Start from a shared boundary

The arrows point from each TypeScript package to the workspace packages it imports in
production. Follow them backward from `contracts` or `charts` to see which packages use it.

```mermaid
flowchart TB
  ui["@dipper/ui"] --> agent["@dipper/agent"]
  ui --> core["@dipper/core"]
  ui --> charts["@dipper/charts"]
  server["@dipper/server"] --> agent
  server --> mcp["@dipper/mcp-server"]
  server --> core
  server --> appkit["@dipper/app-kit"]
  cli["@dipper/cli"] --> core
  cli --> mcp
  mcp --> core
  agent --> core
  core --> contracts["@dipper/contracts"]
  appkit --> contracts
```

- `packages/contracts/src/index.ts` leads to the app file, edit, and dataset contracts. Follow
  them into `packages/core/src/apps/` for permissions, persistence, and execution.
- `packages/app-kit/src/` is what a custom component's code runs with, inside its sandboxed frame.
- `packages/charts/src/index.ts` leads to the chart primitives. The web client's page components
  choose the dataset, translate its fields, and pass rows into those primitives.
- `packages/core/src/loads/run-reader.ts` defines what commands need to know about a run.
  `packages/core/src/dagster/client.ts` connects it to GraphQL through the Dagster adapter.
- `packages/agent/src/browser.ts` defines the chat history and event shapes. The readers in
  `packages/agent/src/chat/` project stored entries and live events into those shapes, and
  `packages/ui/src/client/chat/state.ts` reconciles them for the transcript.

## Keeping this current

Change this page in the same pull request as a change that would make it wrong: a new package or
way in, a new system Dipper talks to, a new store, or a main flow that takes different steps. A
new command, page, or folder inside an existing box needs no change here.
