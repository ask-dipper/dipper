# How packages/core fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws core as one box. This page opens it.
[AGENTS.md](AGENTS.md) says where things are and how to add a command; this page shows how the
folders lean on each other, and where they lean the wrong way.

Core is about 71,000 lines of TypeScript, not counting tests, in 42 folders under `src/` plus a
handful of files at its top. The numbers below were measured on 2026-12-05 by counting the
relative imports between top-level folders of `src/`, leaving out tests and fakes. They will
drift, and the shape matters more than the exact counts.

## The intended shape

Core is meant to read as layers, each using only the ones below it. Imports never point up into
`commands/`, and no file imports another in a cycle. `dependency-cruiser.config.js` enforces both
(`commands-are-the-top-of-core` and `no-circular`).

```mermaid
flowchart TB
  subgraph entry["Entry points"]
    direction LR
    index["index.ts<br/>what Node packages import"]
    browser["browser.ts<br/>schemas and pure functions only"]
  end

  subgraph gate["The gate"]
    direction LR
    registry["registry.ts<br/>every command, runCommand"]
    command["command.ts<br/>defineCommand, role and input checks"]
    surface["surface.ts<br/>what each surface may run"]
    context["context.ts and config.ts<br/>who is calling, and with what"]
  end

  commands["commands/<br/>108 files, 14,000 lines<br/>one file per group: loads.ts, app-publish.ts, cubes.ts, ..."]

  subgraph areas["The work, by what it works on"]
    direction LR
    define["Define<br/>the model and its marts<br/>17,900 lines"]
    show["Show<br/>apps, hubs, home<br/>12,900 lines"]
    load["Load<br/>sources, pipes, loads, Dagster<br/>9,400 lines"]
    govern["Govern<br/>alerts, routines, usage, skills<br/>5,600 lines"]
    code["Code<br/>sandbox and statistics<br/>1,200 lines"]
  end

  found["Foundations<br/>repo, drafts, cube, access, db, dates, ...<br/>7,700 lines"]

  subgraph outside["Outside core"]
    direction LR
    git[("Client repo<br/>git")]
    cube[("Cube")]
    dagster[("Dagster")]
    pg[("Postgres")]
    docker[("Docker<br/>sandbox")]
  end

  entry --> gate --> commands --> areas --> found --> outside

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef cmd fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class index,browser,registry,command,surface,context top
  class commands cmd
  class define,show,load,govern,code work
  class found base
  class git,cube,dagster,pg,docker out
```

`commands/` is the widest layer and the thinnest per file. A command file names the command, its
role, and its input schema, then calls into the folder named for the thing it works on. Its 108
files import from 37 of the 42 folders.

## What is in each box

Each folder, with its size in lines, not counting tests.

```mermaid
flowchart TB
  subgraph define["Define: what the numbers mean"]
    direction LR
    model["model 2.8k<br/>shared edits of the Cube model"]
    cubes["cubes 5.4k<br/>plan a cube edit"]
    metrics["metrics 3.3k<br/>plan a metric edit"]
    dimensions["dimensions 0.6k"]
    terms["terms 0.2k<br/>words with no data yet"]
    events["events 0.4k<br/>the brand's dated events"]
    marts["marts 0.7k<br/>dbt marts as YAML says"]
    dbt["dbt 2.9k<br/>dbt drafts and checks"]
    warehouse["warehouse 0.3k<br/>a developer's SELECT"]
    lineage["lineage 1.3k<br/>source to app graph"]
  end

  subgraph show["Show: what people look at"]
    direction LR
    apps["apps 10.6k<br/>the app file, its draft, ops,<br/>layout, render, export"]
    hubs["hubs 0.5k"]
    home["home 0.6k<br/>pins, tiles, mirror"]
    derived["derived 0.7k<br/>derived datasets in DuckDB"]
    theme["theme 0.5k"]
  end

  subgraph load["Load: getting data in"]
    direction LR
    sources["sources 2.8k<br/>a source's tables and keys"]
    pipes["pipes 1.2k<br/>custom API loaders"]
    loads["loads 1.7k<br/>load, history, drop ports"]
    dagster["dagster 3.7k<br/>Dagster adapters"]
    toolkit["toolkit 0.1k<br/>Pipelines release pin"]
  end

  subgraph govern["Govern: people and their schedules"]
    direction LR
    alerts["alerts 1.2k"]
    routines["routines 1.7k"]
    usage["usage 1.0k<br/>events, caps, ledger"]
    skills["skills 0.8k<br/>built-in skills, plugins"]
    feedback["feedback 0.2k"]
    chat["chat 0.4k<br/>attachments, mentions"]
    small["guide, github, typesafe<br/>0.3k together"]
  end

  subgraph code["Code"]
    direction LR
    sandbox["sandbox 0.4k<br/>one container per run"]
    stats["stats 0.9k<br/>fixed methods in Python"]
  end

  subgraph found["Foundations: used by nearly everything"]
    direction LR
    repo["repo 1.4k<br/>git, the repo lock, files"]
    drafts["drafts 0.5k<br/>versioned draft stores"]
    cubeq["cube 2.0k<br/>Cube's client and queries"]
    access["access 1.3k<br/>people, groups, roles"]
    db["db 0.6k<br/>Postgres tables and stores"]
    leaf["dates, schema, privacy,<br/>web, schedule<br/>1.9k together"]
  end

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  class model,cubes,metrics,dimensions,terms,events,marts,dbt,warehouse,lineage work
  class apps,hubs,home,derived,theme work
  class sources,pipes,loads,dagster,toolkit work
  class alerts,routines,usage,skills,feedback,chat,small work
  class sandbox,stats work
  class repo,drafts,cubeq,access,db,leaf base
```

The biggest single folder is `apps`, at about a seventh of core. `cubes`, `metrics`, `dimensions`, and
`model` are four folders for one job, editing the Cube model: `model` holds what every edit
shares, and the other three each plan one kind of edit on top of it.

## How the boxes actually lean

Arrows are imports, labeled with how many. Solid arrows point down the layers, as intended.
Dotted red arrows point back up or sideways in both directions: those are the leaks.

```mermaid
flowchart TB
  define["Define"]
  show["Show"]
  load["Load"]
  govern["Govern"]
  code["Code"]
  found["Foundations"]

  define -- 112 --> found
  show -- 120 --> found
  load -- 20 --> found
  govern -- 34 --> found
  code -- 17 --> found
  code -- 5 --> define
  load -- 15 --> define
  govern -- 9 --> show
  define -- 11 --> show

  found -. 14 .-> govern
  found -. 12 .-> define
  found -. 12 .-> show
  show -. 8 .-> define
  define -. 11 .-> load

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  class define,show,load,govern,code work
  class found base
  linkStyle 9,10,11,12,13 stroke:#c0392b,stroke-width:2px
```

What this says:

- **No file-level cycles, but a folder-level knot.** dependency-cruiser keeps files acyclic. At
  the level of folders, though, 31 of the 42 folders reach each other in a loop. So "this folder
  sits below that one" isn't true today for most pairs, and a reader can't learn core bottom-up.
- **Foundations import upward 39 times, and two files do almost all of it.** `repo/validate.ts`
  checks a whole client repo, so it imports apps, hubs, home, cubes, events, skills, terms, and
  theme, among others. `db/stores.ts` opens every Postgres store, so it imports alerts, routines, usage, home,
  and feedback. Both are composition: they gather the areas together, which is a job for the top
  of core, not its floor.
- **Define and Show, and Define and Load, lean on each other.** Metrics read apps' dataset
  results, and apps read the model. Sources read dbt and marts, and dbt reads loads. Some of this
  is real coupling in the product: a metric is shown in apps, and a source is turned off only once
  no dbt model reads it.

## Where the knot is tied

The leaks worth untying first, each with the file that makes it. Untying one is a refactor: move
the file up, or move a small shared piece down.

| Leak                                     | Where                                                          | What would untie it                                                       |
| ---------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The repo check imports eight folders above it | `repo/validate.ts`                                             | Move it above the areas, beside the commands that call it                 |
| The database opens every area's store    | `db/stores.ts`                                                 | Let each area hand its store to `db`, or open them in `context.ts`        |
| Cube's client reads metric and model bits | `cube/wording.ts`, `cube/definitions.ts`, `cube/view-coverage.ts` | Move `isIconName` and the view reach types down, and view coverage up      |
| Access borrows a line helper from model  | `access/group-names.ts` imports `lineEnd` from `model/write.ts` | Move `lineEnd` to a leaf such as `repo/yaml-print.ts`                     |
| Loads and Dagster import each other      | `loads/history-trim.ts`, `loads/waiting.ts`, `loads/runner.ts` | Keep run types in `loads`, the port, so only `dagster` imports `loads`     |
| Drafts know about load runs              | `drafts/schemas.ts` imports `LoadRun`                          | Move the run schema to `loads` beside the draft kind that needs it        |

`model-uses.ts` and `model-rename.ts` sit at the core package root. They coordinate the
model files with the app drafts, alerts, and Home choices that reference them. The model folder
owns the Cube file representation and the low-level text edits those workflows use.

## Ports and adapters: the Dagster seam

One part of core is built the way the rest could be. `loads/` says what Dipper needs from
whatever runs jobs, as types. `dagster/` implements those types against Dagster's API, and
`dagster/fake.ts` implements them from recorded replies for tests. `context.ts` picks the real one
only when the stack has `DIPPER_DAGSTER_URL`.

```mermaid
flowchart LR
  cmd["commands/loads.ts,<br/>runs.ts, load-history.ts"] --> port["loads/<br/>the ports: LoadRun,<br/>LoadHistory, Runs"]
  real["dagster/<br/>adapters over Dagster's API"] -- implements --> port
  fake["dagster/fake.ts<br/>recorded replies"] -- implements --> port
  ctx["context.ts"] -- "picks one,<br/>by DIPPER_DAGSTER_URL" --> real
  real --> api[("Dagster")]
  port -. "3 imports back,<br/>the leak in the table" .-> real

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class port,real,fake work
  class cmd,ctx top
  class api out
```

The dotted arrow is the leak from the table above: `loads/` also imports three things from
`dagster/`, so the port isn't yet independent of its adapter.

## What a command is handed

Every command's `run` gets the input, already checked, and a context. The context is how core
reaches the outside without any command opening a connection itself, and it is why a test can
swap in a fake Cube or a fake Dagster.

```mermaid
flowchart LR
  surface(["A surface: web server,<br/>CLI, MCP, sandbox"]) -- "person, stores,<br/>web reader" --> ctx["context.ts<br/>contextFor"]
  config["config.ts<br/>the only reader of<br/>environment variables"] --> ctx
  ctx --> fields["The context<br/>person, surface, now, time zone<br/>repoDir: the client repo<br/>cube: Cube's client<br/>sources: Dagster ports<br/>sandbox: code runs<br/>draftStores, drafts<br/>stores: usage, pins, alerts, routines<br/>web: the page reader"]
  fields --> run["A command's run"]

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class ctx,config top
  class fields,run work
```

## Where to start reading core

1. `command.ts`, then `registry.ts` from `runCommand` down.
2. `context.ts`, to see what a command can reach.
3. One small group end to end: `commands/loads.ts`, then `loads/`, then `dagster/client.ts`.
4. The draft path: `commands/draft.ts`, `commands/model-drafts.ts`, and `drafts/store.ts`.
5. A model edit: `commands/metric-drafts.ts`, then `metrics/`, then `model/write.ts`.
6. `apps/` last. It is the largest folder, and its own subfolders (`drafts/`, `ops/`) each read
   as a small package.

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new top-level folder in
`src/`, a folder moving between areas, or a leak tied or untied. When a leak in the table is
fixed, remove its row, so the table stays the list of what is left to do.
