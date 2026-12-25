# How packages/core fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws core as one box. This page opens it.
[AGENTS.md](AGENTS.md) says where things are and how to add a command; this page shows the layers
its folders form and how they lean on each other.

Core is about 128,000 lines of TypeScript. The app file and operation schemas, and the portable
query and calendar helpers they use, live in `@dipper/contracts`. A script measured the numbers
below on 2026-12-25, leaving out `*.test.ts` files. They will drift, and the shape matters more than
the exact counts.

## The intended shape

Core reads as eleven layers. An area, which is a folder of `src/` or a file beside them, imports
only from its own layer and the ones below it, and the areas in one layer form no loop.
[layers.ts](layers.ts) lists every area in its layer, and `pnpm check:layers` holds the code to it.
Two rules in `dependency-cruiser.config.js` work beside it: `commands-are-the-top-of-core` keeps
imports from pointing up into `commands/`, and `no-circular` stops one file importing another in a
cycle.

```mermaid
flowchart TB
  subgraph entry["Entry"]
    direction LR
    index["index.ts<br/>what Node packages import"]
    browser["browser.ts<br/>schemas and pure functions only"]
    context["context.ts and stores.ts<br/>opens what a command reaches"]
    passes["passes/<br/>work Dipper starts itself"]
  end

  subgraph cmds["Commands"]
    direction LR
    registry["registry.ts<br/>every command, runCommand"]
    commands["commands/<br/>one file per group: loads.ts, app-publish.ts, cubes.ts, ..."]
  end

  whole["Whole workspace<br/>command.ts with the whole Context,<br/>tables/, validate-repo.ts"]
  edits["Model edits<br/>cubes, metrics, dimensions,<br/>model-uses.ts, model-rename.ts"]
  assistant["Assistant<br/>chat, Home, inbox, alerts, routines,<br/>MCP servers, lineage, settings"]
  apps["Apps<br/>apps, hubs, functions, skills, guide, theme"]
  settings["Client settings<br/>dipper.config.yaml and the AI models it names"]
  loading["Loading<br/>sources, pipes, loads, Dagster, dbt"]
  data["Data<br/>the Cube model, the warehouse, queries, the sandbox"]
  found["Foundations<br/>calls/, kernel/, access, repo, drafts, db, schedule, usage"]
  base["Base<br/>config.ts, dates, errors, small helpers"]

  subgraph outside["Outside core"]
    direction LR
    dagster[("Dagster")]
    cube[("Cube")]
    docker[("Docker<br/>sandbox")]
    git[("Client repo<br/>git")]
    pg[("Postgres")]
  end

  entry --> cmds --> whole --> edits --> assistant --> apps --> settings --> loading --> data
  data --> found --> base
  loading --> dagster
  data --> cube
  data --> docker
  found --> git
  found --> pg
  apps --> contracts["@dipper/contracts<br/>app files, edit operations, shared schemas"]
  browser --> contracts

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef cmd fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class index,browser,context,passes top
  class registry,commands,whole cmd
  class edits,assistant,apps,settings,loading,data work
  class found,base,contracts base
  class git,cube,dagster,pg,docker out
```

- **Commands sit above every area they call.** A command file names the command, its role, and its
  input schema, then calls into the folder named for the thing it works on. None of those
  folders imports a command in return.
- **`calls/` holds the command machinery**: who is calling, how a command is defined, and its role
  and input checks. It knows nothing of what a command reaches, so it sits low, in Foundations.
- **`kernel/` keeps work that waits, repeats or changes something**: who asked, who agreed, and how
  it ended ([concept/work.md](../../concept/work.md)). It names no task and imports only `db/`.
- **`command.ts` puts the whole `Context` over that machinery.** Any file may import its types,
  because `Context` still names every area. Running its code follows the layers.

## What is in each box

Each folder by layer, highest first, with its size in lines.

```mermaid
flowchart TB
  subgraph entry["Entry 4.4k"]
    direction LR
    passes["passes 0.6k<br/>each scheduled pass,<br/>and who it runs as"]
    test["test 2.6k<br/>fakes and helpers for tests"]
    entryfiles["index, browser, context,<br/>stores and two more files<br/>1.2k together"]
  end

  subgraph cmds["Commands 21.7k"]
    direction LR
    commands["commands 21.0k<br/>157 files"]
    registry["registry, usage-record<br/>0.7k together"]
  end

  subgraph whole["Whole workspace 1.0k"]
    direction LR
    tables["tables 0.5k<br/>the Postgres tables<br/>and their numbered changes"]
    wholefiles["command, features, store-types,<br/>validate-repo<br/>0.6k together"]
  end

  subgraph edits["Model edits 11.3k"]
    direction LR
    cubes["cubes 8.4k<br/>plan a cube edit"]
    metrics["metrics 1.7k<br/>plan a metric edit"]
    dimensions["dimensions 0.6k"]
    uses["model-uses, model-rename<br/>0.6k together"]
  end

  subgraph assistant["Assistant 16.3k"]
    direction LR
    routines["routines 2.7k"]
    mcp["mcp 2.6k<br/>MCP servers the chat uses"]
    inbox["inbox 1.3k<br/>notices, approvals, receipts"]
    home["home 2.4k<br/>pins, tiles, mirror"]
    alerts["alerts 1.5k"]
    chat["chat 1.3k<br/>attachments, mentions"]
    lineage["lineage 1.2k<br/>source to app graph"]
    settings["settings 1.2k<br/>changes to the workspace's settings"]
    small["feedback, hosts, github,<br/>auto-allow, chat-steps<br/>0.8k together"]
  end

  subgraph apps["Apps 27.0k"]
    direction LR
    appfiles["apps 22.5k<br/>the app file, its draft, ops,<br/>layout, render, export"]
    functions["functions 1.2k<br/>saved Python functions"]
    skills["skills 1.1k<br/>built-in, brand and personal"]
    hubs["hubs 1.0k"]
    theme["theme 0.6k"]
    library["library 0.5k<br/>sharing, and search by name"]
    guide["guide 0.2k"]
  end

  subgraph client["Client settings 2.9k"]
    direction LR
    ai["ai 2.4k<br/>providers, models, keys"]
    config["client-config 0.3k<br/>reads and edits<br/>dipper.config.yaml"]
    calls["ai-calls 0.1k<br/>metered model calls<br/>outside a conversation"]
  end

  subgraph loading["Loading 18.5k"]
    direction LR
    loads["loads 5.4k<br/>load, history, drop<br/>and check ports"]
    dbt["dbt 5.1k<br/>dbt drafts and checks"]
    dagster["dagster 4.0k<br/>Dagster adapters"]
    sources["sources 2.7k<br/>a source's tables and keys"]
    pipes["pipes 1.3k<br/>custom API loaders"]
  end

  subgraph data["Data 13.4k"]
    direction LR
    model["model 5.0k<br/>the Cube model's files,<br/>shared by every edit"]
    cubeq["cube 2.8k<br/>Cube's client and queries"]
    warehouse["warehouse 1.4k<br/>a developer's SELECT"]
    derived["derived 1.1k<br/>SQL over rows in DuckDB"]
    marts["marts 0.9k<br/>dbt marts as YAML says"]
    query["query 0.9k<br/>query.run and coverage"]
    sandbox["sandbox 0.6k<br/>one container per run"]
    words["events, terms, geo,<br/>repo-validation<br/>0.7k together"]
  end

  subgraph found["Foundations 8.8k"]
    direction LR
    access["access 1.6k<br/>people, groups, roles"]
    repo["repo 1.6k<br/>git, the repo lock, files"]
    usage["usage 1.3k<br/>events, caps, ledger"]
    schedule["schedule 1.0k<br/>cron, leases, pass names"]
    toolkit["toolkit 0.9k<br/>Dipper Connectors' contract<br/>and release pin"]
    drafts["drafts 0.9k<br/>versioned draft stores"]
    web["web 0.5k<br/>the page reader"]
    kernel["kernel 1.5k<br/>work that waits, who agreed,<br/>and how it ended"]
    machinery["calls 0.3k<br/>the command machinery"]
    db["db 0.2k<br/>Postgres and DuckDB"]
    foundfiles["typesafe, surface, asks,<br/>email, brand-context<br/>0.5k together"]
  end

  subgraph base["Base 2.7k"]
    direction LR
    native["native 0.4k<br/>the optional Rust library"]
    leaf["dates, schema, privacy<br/>0.6k together"]
    basefiles["config, errors, gate, json<br/>and 14 more files<br/>1.7k together"]
  end

  entry --> cmds --> whole --> edits --> assistant --> apps --> client --> loading --> data
  data --> found --> base

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef cmd fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  class passes,test,entryfiles top
  class commands,registry,tables,wholefiles cmd
  class cubes,metrics,dimensions,uses work
  class routines,mcp,inbox,home,alerts,chat,lineage,settings,small work
  class appfiles,functions,skills,hubs,theme,library,guide work
  class ai,config,calls,loads,dbt,dagster,sources,pipes work
  class model,cubeq,warehouse,derived,marts,query,sandbox,words work
  class access,repo,usage,schedule,toolkit,drafts,web,kernel,machinery,db,foundfiles base
  class native,leaf,basefiles base
```

`geo/` holds the place cubes a new client starts with. The app runtime owns permissions, query
execution, and draft persistence, and reads and writes the app contract through `@dipper/contracts`.

`cubes`, `metrics`, `dimensions`, and `model` are four folders for one job, editing the Cube model.
`model` holds what every edit shares, low enough for apps and Home to read it. The other three each
plan one kind of edit, high enough to look for what uses a member before they change it.

## How the boxes actually lean

Each row is a layer and each column a layer it imports from, both lowest first. A number counts
imports of a file in another area, once for each file that imports it.

| From            | Base | Found. | Data | Load. | Client | Apps | Assist. | Edits | Whole | Cmds | Entry |
| --------------- | ---: | -----: | ---: | ----: | -----: | ---: | ------: | ----: | ----: | ---: | ----: |
| Base            |   12 |        |      |       |        |      |         |       |       |      |       |
| Foundations     |   48 |     24 |      |       |        |      |         |       |       |      |       |
| Data            |   79 |     41 |   73 |       |        |      |         |       |       |      |       |
| Loading         |   88 |    119 |   43 |   119 |        |      |         |       |       |      |       |
| Client settings |   31 |     14 |    3 |       |      7 |      |         |       |       |      |       |
| Apps            |  170 |    101 |   84 |     1 |      7 |   29 |         |       |       |      |       |
| Assistant       |   87 |     78 |   57 |    18 |     29 |   26 |      19 |       |       |      |       |
| Model edits     |   57 |     49 |  257 |       |        |    2 |       3 |    38 |       |      |       |
| Whole workspace |    5 |     21 |   12 |     1 |      4 |   15 |      22 |     1 |     4 |      |       |
| Commands        |  201 |    226 |  142 |   203 |     29 |  181 |      83 |    84 |   149 |  132 |       |
| Entry           |   32 |     86 |   31 |    50 |     27 |   78 |      95 |    11 |    21 |   19 |     8 |

What this says:

- **Nothing points up**, and `layers.ts` lists no exceptions.
- **The `Context` type still ties the lower layers to the rest.** The table leaves out 197 imports of
  `command.ts`'s types from the layers below it, most of them in Apps, Loading, Model edits, and
  Assistant. A function that takes the whole `Context` names every area, whatever it uses.
- **Some of the weight is real coupling in the product.** Model edits lean hardest on Data, where
  the model's files are. They also reach apps, alerts, and Home, through `model-uses.ts`, since a
  metric is shown there. Sources read dbt, since a source is turned off only once no dbt model reads it.
- **Core assembles validation and stores near the top.** `validate-repo.ts` coordinates the checks
  owned by the areas, such as apps, hubs, cubes, events, skills, terms, and theme. `stores.ts` opens
  the feature stores. `db/` owns pooling and transactions, and `tables/` owns the tables and checks
  that a database isn't behind the code.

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

`model-uses.ts` and `model-rename.ts` sit at the root of `src/`. They coordinate the model files with
the app drafts, alerts, and Home choices that reference them. The model folder owns the Cube file
representation and the low-level text edits those workflows use.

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
build. The workflow in `passes/trim-builds.ts` connects Dagster's readers and runs the
rebuild command with the original developer's current access.
`dagster/client.ts` connects those ports to the GraphQL transport. `dagster/job-operations.ts`
supplies job discovery and launch for draft checks, lookup jobs, and the load adapter in
`dagster/load-jobs.ts`. `dagster/recent-runs.ts` finds each load's and schedule's newest runs: it
reads the newest runs once and looks up only the few loads they leave out. Load commands and draft checks can read run status using either the real
adapter or a fake.

## What a command is handed

Every command's `run` gets the input, already checked, and a context. The context is how core
reaches the outside without any command opening a connection itself, and it is why a test can
swap in a fake Cube or a fake Dagster.

```mermaid
flowchart LR
  surface(["A surface: web server,<br/>CLI, MCP, sandbox"]) -- "person, stores,<br/>web reader" --> ctx["context.ts<br/>contextFor"]
  config["config.ts<br/>the only reader of<br/>environment variables"] --> ctx
  ctx --> fields["The context<br/>person, surface, now, time zone<br/>repoDir: the client repo<br/>cube: Cube's client<br/>loads, runs, ...: Dagster ports<br/>sandbox: code runs<br/>draftStores, drafts<br/>stores: usage, Home, alerts, routines<br/>web: the page reader"]
  fields --> run["A command's run"]

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class ctx,config top
  class fields,run work
```

## Trace a command from the entry point

1. `calls/command.ts`, then `registry.ts` from `runCommand` down.
2. `command.ts`, to see what a command can reach, and `context.ts`, which opens it.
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
- `routines/lifecycle.ts` owns routine changes. `routines/due.ts` and `routines/manual.ts` start
  a run on schedule and on demand, `routines/task.ts` is what each run does in a chat,
  `routines/plain.ts` what one without a chat does, through `tasks/one.ts`, and `routines/history.ts` reads what the runs say of a routine.
- `passes/open.ts` makes every scheduled pass over ports for email, the agent, and the Home
  mirror, and `passes/work.ts` says what each does. The web server's timers and the schedule
  commands call the same functions. One effect stays outside commands on purpose, as bookkeeping
  of another: pausing a routine whose conversation its owner deleted.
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

Put a new area in [layers.ts](layers.ts), in the layer that describes it and that its imports allow.
Change this page in the same pull request as a change that moves a box: a new folder in `src/`, a
folder moving to another layer, or a new layer or exception in `layers.ts`.
