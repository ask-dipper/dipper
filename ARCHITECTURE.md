# How Dipper fits together

A picture of the codebase: what the parts are, how they connect, and how the main flows run
through them. It is conceptual, not a file list. [README.md](README.md) says where each folder is,
and the spec, [CONCEPT.md](CONCEPT.md), says why each part works as it does.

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
    door{{"runCommand<br/><i>registry.ts</i><br/>the one door"}}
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
    dagster["Dagster<br/>runs Pipelines' jobs"]
    box["Sandbox container<br/><i>packages/data-core</i><br/>Python, no network"]
    pg[("Postgres<br/>sign-ins, usage, alerts,<br/>routines, pins, feedback")]
  end

  wh[("Warehouse<br/>DuckLake or Snowflake")]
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

- **The web server hosts three ways in.** The browser's command calls, the chat agent, and the
  `/mcp` endpoint all live in one Node process. The CLI is the only way in that runs on its own.
- **The web client composes `@dipper/charts` with application data.** The renderer has no
  Dipper package dependencies. The agent, MCP server, and CLI each reach commands through
  `@dipper/core`.
- **Dipper holds no warehouse login.** Rows come only through Cube, and the warehouse changes only
  when Dipper asks Dagster to start a Pipelines job by name.

## One command call

Whichever way in a call comes from, it takes the same steps. This is why a rule added to a command
holds on the web, in the CLI, in chat, and over MCP at once.

```mermaid
flowchart LR
  req(["A call<br/>name, input, person, surface"]) --> known{"A command<br/>by that name?"}
  known -- no --> fail(["Failure envelope"])
  known -- yes --> surface{"Does this surface<br/>offer it?<br/><i>surface.ts</i>"}
  surface -- no --> fail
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
  class fail bad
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
  tool(["The AI model asks<br/>for a write"]) --> judge{"Did the person's own<br/>message ask for this?<br/><i>hooks/auto-allow.ts</i>"}
  judge -- clearly yes --> run["Dipper runs the call it kept,<br/>once, as the person"]
  judge -- not sure --> ask["Ask the person<br/>'Archive Weekly sales?'"]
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

Two repos share this path. [Pipelines](https://github.com/ask-dipper/pipelines) loads and stages.
Dipper builds everything above staging, and steers Pipelines only by naming a job for Dagster to
start.

```mermaid
flowchart LR
  subgraph pipelines["Pipelines, a separate repo"]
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
staging tables, so every test and the local stack run with no Pipelines and no Dagster.

## Code the agent writes

Some work needs more than one command at a time, such as a forecast or twelve tiles at once. The
agent writes Python, and Dipper runs it in a container that can do nothing but call commands back.
The statistics commands run their fixed methods the same way.

```mermaid
flowchart LR
  agent(["Chat agent"]) -- code.run --> core["packages/core<br/><i>sandbox/</i>"]
  core -- "starts one container per run" --> box
  subgraph box["Sandbox container: no network, no secrets, 60 seconds"]
    script["The script<br/>pandas, SciPy, DuckDB"] --> mod["dipper module<br/><i>packages/data-core</i>"]
  end
  mod -- "one JSON line out" --> door{{"runCommand<br/>as the person"}}
  door -- "one JSON line back" --> mod
  door --> reads["Reads and draft edits run"]
  door --> held["Writes that would ask are listed,<br/>and the agent asks once for the batch"]

  classDef door fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class door door
  class core,reads,held work
  class script,mod out
```

## What runs with nobody asking

A stack has one web server and nothing else that wakes, so the timers live there
(`packages/server/src/schedule.ts`, and the agent's `follow/` for followed runs). Each pass
runs commands like any other caller.

```mermaid
flowchart LR
  clock(["A timer in the web server"]) --> alerts["Alerts<br/>a person's scheduled checks"]
  clock --> routines["Routines<br/>a person's scheduled prompts"]
  clock --> rollup["Nightly usage rollup"]
  clock --> mirror["Home's mirror<br/>fresh tiles for the home page"]
  clock --> followed["Followed runs<br/>read every 15 seconds"]
  routines --> agent["Chat agent"]
  followed --> agent

  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  class alerts,routines,rollup,mirror,followed,agent way
```

## What keeps it honest

The checks are part of the design, since most of this code was written by agents.

```mermaid
flowchart LR
  commit(["git commit"]) --> hook["Commit hook<br/>secret scan, data-file check,<br/>format and lint-fix"]
  hook --> push(["git push"]) --> prepush["Push hook<br/>blocked names, secrets"]
  prepush --> ci["CI on main<br/>every check, and the tests<br/>the push can affect"]
  ci --> nightly["Nightly<br/>every test"]

  local(["pnpm check"]) --> kinds["Format, lint, types, unused code, copied code,<br/>import rules, suppressions, docs links, tests"]
  stackt(["pnpm test:stack"]) --> real["Tests against the real local stack<br/>Cube, Postgres, the sandbox image"]
  evals(["pnpm eval"]) --> answers["The agent's answers to checked questions,<br/>on a real AI model"]

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class hook,prepush,ci,nightly,kinds,real,answers work
```

## What the maps show

Observations from drawing these pages on 2026-12-05. Each package page has the measured details.

```mermaid
flowchart TB
  subgraph holds["What holds"]
    direction LR
    h1["One door<br/>every surface runs runCommand"]
    h2["Acyclic package imports<br/>charts and contracts have no Dipper dependencies"]
    h3["A real seam<br/>loads/ ports, dagster/ adapters, a fake"]
  end

  subgraph boundaries["Where coordination lives"]
    direction LR
    core["core<br/>change-repo.ts checks model views"]
    ui["ui<br/>routes.tsx composes pages and shell"]
    agent["agent<br/>chat/ assembles history and events"]
  end

  core --> repo["repo/ writes files and commits"]
  ui --> primitives["navigation/ and data/ hold shared contracts"]
  agent --> storage["conversations/ stores entries"]
```

- Every surface reaches commands through `runCommand`. Core reads reusable app definitions
  from `@dipper/contracts`, and the browser uses chart primitives from `@dipper/charts`.
- The original audit found folder cycles in 31 of 42 core folders and 9 of 10 agent folders.
  The paths in the diagram show where cross-feature coordination now lives. Dependency-cruiser
  catches file-level cycles.
- **The weight is lopsided.** Core and the web client were about 70,000 and 65,000 lines in the
  original audit. The shared packages now hold about 6,900 lines of chart primitives and 5,000
  lines of app and dataset contracts. The CLI and the MCP server are under 1,000 each.
- **The web server does a lot in one process.** It serves the browser's commands, the chat agent,
  the `/mcp` endpoint, sign-in, and every timer. That fits one stack per client, and it is the
  piece whose failure takes the most down with it.
- **One spec gap.** [The edit lifecycle](concept/edit-lifecycle.md) keeps app drafts in a Pi
  Durable document. Today a file per draft stands in for that (`packages/core/src/drafts/store.ts`).
- **The docs are accurate.** Every `AGENTS.md` and spec page checked while drawing these matched
  the code, which is why the maps took minutes, not days.

## Where to start reading

### Trace a command from its entry point

Start with the surface that makes the call, then follow it into core:

1. For the CLI, start at `packages/cli/src/cli.ts`. For the browser, start at
   `packages/server/src/commands.ts`. For external MCP, start at
   `packages/mcp-server/src/handler.ts`. [packages/ui/ARCHITECTURE.md](packages/ui/ARCHITECTURE.md)
   and [packages/server/ARCHITECTURE.md](packages/server/ARCHITECTURE.md) also map the web app.
2. For chat, start at `packages/server/src/chat.ts` and follow it into the agent's
   `extension.ts`, `tools/commands.ts`, and `hooks/writes.ts`. [packages/agent/ARCHITECTURE.md](packages/agent/ARCHITECTURE.md)
   shows how chat chooses a command and asks before a write.
3. The surfaces converge at `packages/core/src/registry.ts`. Read it with `command.ts` for
   the shared dispatch and authorization rules. [packages/core/ARCHITECTURE.md](packages/core/ARCHITECTURE.md)
   maps the rest of core.
4. Follow one command into a group such as `packages/core/src/commands/loads.ts` and its test.
   For the draft and publish path, follow `packages/core/src/commands/draft.ts` into `drafts/`.
   The `fixtures/client` directory holds a complete example of the client repo those commands use.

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
  cli["@dipper/cli"] --> core
  mcp --> core
  agent --> core
  core --> contracts["@dipper/contracts"]
```

- `packages/contracts/src/index.ts` leads to the app file, edit, and dataset contracts. Follow
  them into `packages/core/src/apps/` for permissions, persistence, and execution.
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
