# How packages/core fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws core as one box. This page opens it.
[AGENTS.md](AGENTS.md) says where things are and how to add a command; this page shows the layers
its folders form and how they lean on each other.

The app file and operation schemas, and the portable query and calendar helpers they use, live in
`@dipper/contracts`.

## The intended shape

Core reads as layers. An area, which is a folder of `src/` or a file beside them, imports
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

`geo/` holds the place cubes a new client starts with. The app runtime owns permissions, query
execution, and draft persistence, and reads and writes the app contract through `@dipper/contracts`.

`cubes`, `metrics`, `dimensions`, and `model` are four folders for one job, editing the Cube model.
`model` holds what every edit shares, low enough for apps and Home to read it. The other three each
plan one kind of edit, high enough to look for what uses a member before they change it.

## How the layers lean on each other

- **Nothing points up**, and `layers.ts` lists no exceptions.
- **The `Context` type still ties the lower layers to the rest.** The layers below
  `command.ts` still import its types, most often in Apps, Loading, Model edits, and Assistant. A function that takes the whole `Context` names every area, whatever it uses.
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
`loads/history-adopt-ask.ts` checks the copied days a person names, and `loads/history-adopt-report.ts`
reads the job's whole report. `toolkit/connector-jobs.ts` holds that job's names and compares them with
the contract.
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
- `notes/` is a foundation. It stores revisions and publications and selects the version known
  at a given time. Read published notes through `readNotes` in `commands/note-access.ts`, not
  the store: it checks current access to every subject and masks contact details.
- `repo/` owns file and git operations. Root workflows such as `validate-repo.ts` and
  `model-rename.ts` coordinate the features that use them.

## Keeping this current

Put a new area in [layers.ts](layers.ts), in the layer that describes it and that its imports allow.
Change this page in the same pull request as a change that moves a box: a new folder in `src/`, a
folder moving to another layer, or a new layer or exception in `layers.ts`.
