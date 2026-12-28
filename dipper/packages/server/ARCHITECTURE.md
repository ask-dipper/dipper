# How packages/server fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws the web app as two boxes, the web client
and the web server. This page opens the server, and
[packages/ui/ARCHITECTURE.md](../ui/ARCHITECTURE.md) opens the client and shows the routes the
browser calls. [AGENTS.md](AGENTS.md) says where things are.

The server imports `@dipper/core`, `@dipper/agent`, and `@dipper/mcp-server`. It serves the
client's files from `packages/ui` by path and imports no client code.

## One process

Start in [main.ts](src/main.ts). It opens the stores and optional Home mirror, sets up sign-in when
configured, and opens the chat agent if the stack has an AI model. After
[startServer](src/server.ts) begins listening, `main.ts` starts the schedules.

```mermaid
flowchart LR
  main(["main.ts"]) --> stores[("Postgres stores<br/>or memory")]
  main --> agent["The chat agent<br/>chat-agent.ts"]
  main --> srv["server.ts<br/>Express, 127.0.0.1 only"]
  main --> timers["timers.ts<br/>when each pass is made"]

  main --> pool["read-pool.ts<br/>shares reads out"]
  routes --> pool
  pool --> workers["Worker threads<br/>read-worker.ts"]

  srv --> health["telemetry/routes.ts<br/>health and version"]
  srv --> mcp["/mcp<br/>identifyMcp, mcpHandler"]
  srv --> boundary["request-boundary.ts<br/>browser requests"]
  boundary --> signin["sign-in.ts, oauth.ts<br/>Better Auth"]
  boundary --> person["person.ts<br/>identify the caller"]
  person --> routes["commands.ts, chat.ts"]
  boundary --> client["client.ts<br/>Vite or the built client"]

  timers --> passes["Core's openSchedule<br/>what each pass does"]
  routes -- "schedule.run, routine.run" --> passes

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class main top
  class srv,health,mcp,boundary,person,routes,signin,client,pool way
  class agent,timers,passes,stores,workers work
```

## Follow a request

Read `webApp` and `startServer` in [server.ts](src/server.ts) in registration order.

1. [Request IDs](src/telemetry/request-id.ts) come first so even [health and version
   requests](src/telemetry/routes.ts) get one.
2. `/mcp` uses [identifyMcp](src/person.ts) and the [MCP handler](../mcp-server/src/handler.ts).
   MCP checks the host and origin itself. [request-boundary.ts](src/request-boundary.ts) checks
   the browser routes that follow.
3. [Sign-in](src/sign-in.ts) reads its own request bodies. Chat messages can hold images and CSVs,
   so they get a larger body limit. Both body parsers precede the default JSON parser.
4. [person.ts](src/person.ts) supplies `identify` to the [command](src/commands.ts) and
   [chat](src/chat.ts) routes.
   [client.ts](src/client.ts) serves the page after the API routes.
   [errors.ts](src/errors.ts) handles errors passed along by the routes.

## Compiling custom apps and components

[The compiler](src/custom-bundler.ts) shares a build among cards that ask for the same code.
It keeps up to 48 finished bundles or 16 million characters of JavaScript and CSS, whichever
comes first. It drops the least recently used bundles first and releases them all after ten
minutes without a cache hit or insertion. The next request builds the app again.

[The web launcher](../../stack/web-server.sh) sets `MIMALLOC_PURGE_DELAY=0` by default
so Rolldown can return free pages to the operating system as it finishes a build.

## Reads on worker threads

One thread uses one core, so a page of big queries would keep chat, sign-in and everyone's small
requests waiting. With a database and `DIPPER_READ_WORKERS` set, the server answers reads on that many
worker threads instead. They are off by default, since queries then take longer and memory rises.

1. A command says `thread: true` when nothing it reaches lives only on the main thread.
   [commands.ts](src/commands.ts) decides who is asking, then
   [read-elsewhere.ts](src/read-elsewhere.ts) hands such a command to the
   [pool](src/read-pool.ts). While no worker is ready, the main thread runs it.
2. The [worker](src/read-worker.ts) reads `access.yaml` again, builds the caller's context as
   [the main thread](src/services.ts) does, and sends back the reply's bytes and its usage event,
   which the main thread records. [read-protocol.ts](src/read-protocol.ts) lists every message and
   the settings a worker gets, which leave out the sign-in secret.
3. DuckDB, browsers, code runs and anything else with one limit for the whole server stay on the
   main thread. [main-only.ts](src/main-only.ts) stands in for them. A read that needs one stops with
   `NeedsMain` ([main-thread.ts](../core/src/main-thread.ts)), and the main thread runs the whole
   command itself, which `read_worker_needs_main` logs.
4. A write to the client repo tells the workers before its reply is sent, so the next read shows it.
5. [read-threads.ts](src/read-threads.ts) replaces a worker that ends or hangs. Its reads go to
   another worker once, never to the main thread, which a read too big for a worker would take down.
   A read that ends both its workers also fails the other reads that were on both.
   When five end within a minute, the main thread serves alone for five minutes. A worker's memory
   limit holds only while `NODE_OPTIONS` doesn't set `--max-old-space-size`, which wins over it.

Each thread has a share of Cube's turns (`cubeShare` in [turns.ts](../core/src/cube/turns.ts)), so all
of them together ask no more of Cube than one did. A person's own limit counts per thread.

## Schedules and shutdown

[main.ts](src/main.ts) opens the scheduled passes with core's
[openSchedule](../core/src/passes/open.ts), giving it the agent and the Home mirror. The
commands this server runs reach the same object, so `schedule.run` and a timer share one lease
for each pass, and `schedule.status` reads what both did.
[timers.ts](src/timers.ts) starts a timer for each pass this process can make.
[startEvery](src/schedule.ts) runs a pass immediately and skips a tick if the previous pass
is still running.

- Routines, their checks and summaries are looked at each minute. While chat is off, a routine with a
  prompt waits and no summary is written. Old routine runs are deleted on a
  timer of their own.
- [Work](../../concept/work.md) that waits is done as it falls due, on a loop of its own, and a pass
  looks again each minute.
- History trims check Dagster each minute when configured.
  [Core](../core/src/passes/trim-builds.ts) looks for a completed trim that still
  needs its first reporting build. Once a build exists, a developer decides whether to retry it.
- Home checks the client's refresh schedule each minute if its [mirror](src/home-mirror.ts) opened.
- Usage checks hourly and rolls up once per UTC day.

[runUntilShutdown](src/shutdown.ts) releases resources in reverse order, including on a failed
startup. The server and schedules stop together, then the read workers, before the agent and stores
close.

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new server route, a new
timer, a new store, or something else that only the main thread may do.
