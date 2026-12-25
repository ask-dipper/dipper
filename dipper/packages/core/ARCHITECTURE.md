# How packages/core fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws core as one box. This page opens it.
[AGENTS.md](AGENTS.md) says where things are and how to add a command; this page shows how the
folders lean on each other, and where they lean the wrong way.

The original audit counted about 71,000 lines of TypeScript in core, excluding tests.
About 4,000 lines now live in `@dipper/contracts`, which holds the app file and operation schemas
and the portable query and calendar helpers they use. The numbers below were measured on 2026-12-05 by counting the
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
    code["Code<br/>sandbox and functions<br/>1,300 lines"]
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
  areas --> contracts["@dipper/contracts<br/>app files, edit operations, shared schemas"]
  browser --> contracts

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef cmd fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class index,browser,registry,command,surface,context top
  class commands cmd
  class define,show,load,govern,code work
  class found,contracts base
  class git,cube,dagster,pg,docker out
```

`commands/` is the widest layer and the thinnest per file. A command file names the command, its
role, and its input schema, then calls into the folder named for the thing it works on. The sizes and counts in these
diagrams come from the original architecture audit.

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
    toolkit["toolkit 0.1k<br/>Dipper Connectors release pin"]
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
    functions["functions 0.9k<br/>saved Python functions"]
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
  class sandbox,functions work
  class repo,drafts,cubeq,access,db,leaf base
```

The app runtime owns permissions, query execution, and draft persistence. It reads and writes
the app contract through `@dipper/contracts`. `cubes`, `metrics`, `dimensions`, and
`model` are four folders for one job, editing the Cube model: `model` holds what every edit
shares, and the other three each plan one kind of edit on top of it.

## How the boxes actually lean

Arrows are imports, labeled with how many. Solid arrows point down the layers, as intended.
Dotted red arrows point back up or sideways in both directions. The counts are from the
original architecture audit, before repo validation moved to the package root.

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
  the folder level, the original audit found one loop reaching 31 of 42 folders. The shared
  contracts and workflow entry points below identify boundaries that can be read independently.
- **Core assembles validation and stores at its root.** `validate-repo.ts` coordinates
  the checks owned by apps, hubs, cubes, events, skills, terms, and theme. `stores.ts` opens
  the feature stores. The database layer owns pooling, transactions, and schema checks.
- **Define and Show, and Define and Load, lean on each other.** Metrics read apps' dataset
  results, and apps read the model. Sources read dbt and marts, and dbt reads loads. Some of this
  is real coupling in the product: a metric is shown in apps, and a source is turned off only once
  no dbt model reads it.

## Shared contracts and workflows

Cube metadata readers use the view reach contract in `cube/view-reach.ts`.
The model layer builds the join graph and implements that contract from published files.
The query request supplies a loader for that graph. The Cube adapter calls it only
when it needs to explain a join-path error.
Cube metadata and model edits share the Lucide name check in `@dipper/contracts`.
Draft check responses read the small `loads/run.ts` schema directly, and the load runner uses
the same schema in its results. The `query/` workflow reads coverage before running
the query and combines public Cube metadata with model files to find the sources behind
managed views. `cube/` supplies the underlying query and metadata operations.

`model-uses.ts` and `model-rename.ts` sit at the core package root. They coordinate the
model files with the app drafts, alerts, and Home choices that reference them. The model folder
owns the Cube file representation and the low-level text edits those workflows use.

## Ports and adapters: the Dagster seam

One part of core is built the way the rest could be. `loads/` says what Dipper needs from
whatever runs jobs, as types. `dagster/` implements those types against Dagster's API, and
`dagster/fake.ts` implements them from queued replies for tests. `context.ts` picks the real one
only when the stack has `DIPPER_DAGSTER_URL`.

```mermaid
flowchart LR
  cmd["commands/loads.ts,<br/>runs.ts, load-history.ts"] --> port["loads/<br/>the ports: LoadRun,<br/>LoadHistory, Runs"]
  real["dagster/<br/>adapters over Dagster's API"] -- implements --> port
  fake["dagster/fake.ts<br/>queued replies"] -- implements --> port
  ctx["context.ts"] -- "picks one,<br/>by DIPPER_DAGSTER_URL" --> real
  real --> api[("Dagster")]

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class port,real,fake work
  class cmd,ctx top
  class api out
```

The run-reading port and queued-run schemas live alongside the load port under `loads/`.
History trim commands share the report validation and receipt-linked rebuild workflow there.
`loads/history-trim-reconcile.ts` decides which completed trims still need a first reporting
build. The root workflow in `passes/trim-builds.ts` connects Dagster's readers and runs the
rebuild command with the original developer's current access.
`dagster/client.ts` connects those ports to the GraphQL transport. `dagster/job-operations.ts`
supplies job discovery and launch for draft checks, lookup jobs, and the load adapter in
`dagster/load-jobs.ts`. Load commands and draft checks can read run status using either the real
adapter or a fake.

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

## Trace a command from the entry point

1. `command.ts`, then `registry.ts` from `runCommand` down.
2. `context.ts`, to see what a command can reach.
3. One small group end to end: `commands/loads.ts`, then `loads/`, then `dagster/client.ts`.
4. The draft path: `commands/draft.ts`, `drafts/kind.ts`, and `drafts/store.ts`.
5. A model edit: `commands/metric-drafts.ts`, then `metrics/`, then `model/write.ts`.
6. `apps/` last. It is the largest folder, and its own subfolders (`drafts/`, `ops/`) each read
   as a small package.

## Start from a shared boundary

- `@dipper/contracts` defines app files, edit operations, and query results. Its dataset readers
  find the inputs and upstreams a dataset depends on, including parameters in derived SQL.
  Core's `apps/` adds repo access, permissions, and dataset execution.
- `cube/` supplies Cube metadata and query operations. `query/` composes them with model
  reachability, freshness, and SQL execution.
- `loads/run.ts` and `loads/run-reader.ts` define run status and the read port. `dagster/`
  supplies the adapter, and command workflows use the port. `loads/history-plan.ts` lets the
  web preview and Dagster adapter count backfill runs by the same policy.
- `routines/lifecycle.ts` owns routine changes. `routines/manual.ts` and `routines/scheduler.ts`
  start the runner on demand and on schedule, respectively, and share the outcome recording.
- `passes/open.ts` makes every scheduled pass over ports for email, the agent, and the Home
  mirror, and `passes/work.ts` says what each does. The web server's timers and the schedule
  commands call the same functions. Two effects stay outside commands on purpose, as bookkeeping
  of one another caused: recording how a routine's turn ended, and pausing a routine whose
  conversation its owner deleted.
- `model/reads.ts` resolves marts and lookups for Cube, dbt, and lineage. `model/member-plan.ts`
  lays out the YAML and access policy shared by drafts of metrics, segments, and dimensions.
  `model/open-drafts.ts` reads those drafts for lineage and the checks before renaming or
  removing a cube or renaming a member. It only needs the shared draft stores.
- `warehouse/tables.ts` reads table metadata and samples through temporary Cube drafts for
  sources, marts, cube joins, and dbt cleanup. `warehouse/sample-rows.ts` sets the shared
  row and text limits for raw tables and mart rows.
- `warehouse/query.ts` checks each SELECT before it creates a Cube draft. Warehouse queries and
  metric expressions share DuckDB's parser in `db/parse-sql.ts` and apply their own SQL rules.
- `marts/table.ts` infers the warehouse table name from published Cube models. Cube drafts and
  dbt snapshot history reads use the same database and schema rules.
- `drafts/kind.ts` defines how versioned drafts plug into the shared commands. Each feature
  owns the rules for the draft it defines. `loads/draft-checks.ts` handles scratch commits,
  verification, and cleanup for drafts checked by Dagster. `pipes/check-draft.ts` and
  `pipes/publish-draft.ts` apply those steps to connector drafts. `dbt/draft-checks.ts`,
  `dbt/rules-check.ts`, and `dbt/publish.ts` apply them to models, snapshots, and seeds.
- `repo/` owns file and git operations. Root workflows such as `validate-repo.ts` and
  `model-rename.ts` coordinate the features that use them.

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new top-level folder in
`src/`, a folder moving between areas, or an import that changes the direction between layers.
