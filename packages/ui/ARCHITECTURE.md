# How packages/ui fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws the web app as two boxes, the web client
and the web server. This page opens both. [AGENTS.md](AGENTS.md) says where things are and how to
build a screen; this page shows how the parts lean on each other.

`packages/ui` is two programs in one package. The client is about 59,000 lines of React, not
counting tests, stories, or the copied shadcn code in `src/vendor/`. The server is about 2,900
lines of Node. Chart primitives live in the browser-only `@dipper/charts` package. Import
counts below are from the 2026-12-05 audit, which excluded tests and stories.

## Two programs, one door each way

The browser reaches the server only through `api.ts` (and `chat-api.ts` for the chat), and the
server reaches Dipper only through `@dipper/core`, `@dipper/agent`, and `@dipper/mcp-server`.
Browser code imports core only from `@dipper/core/browser`, which `dependency-cruiser.config.js`
enforces.

```mermaid
flowchart LR
  subgraph browser["The browser: src/client"]
    direction TB
    main["main.tsx"] --> shell["shell/<br/>top bar, search, chat dock"]
    main --> routes["routes.tsx<br/>assembles routes"]
    routes --> pages["pages/<br/>one folder per page"]
    shell --> nav["navigation/<br/>router and shortcuts"]
    pages --> nav
    pages --> feats["Features<br/>chat, drafts, library,<br/>app view, app menu"]
    feats --> prims["Primitives<br/>components, layout,<br/>inputs, states, data"]
    prims --> api["api.ts<br/>parses every reply<br/>with a core schema"]
    feats --> chatapi["chat/chat-api.ts"]
    view["view/<br/>the view Claude and<br/>ChatGPT draw results in"] --> hostapi["host-api.ts"]
  end

  subgraph server["The web server: src/server"]
    direction TB
    cmds["commands.ts<br/>POST /api/commands/:name"]
    chat["chat.ts<br/>/api/chat/...<br/>events as a stream"]
    signin["sign-in.ts, person.ts<br/>Better Auth, who is asking"]
    mcp["/mcp"]
    static["client.ts<br/>serves the built client"]
  end

  prims --> charts["@dipper/charts<br/>scales, axes, marks, tooltips"]
  api -- "JSON" --> cmds
  chatapi -- "send a message" --> chat
  chat -. "server-sent events" .-> chatapi
  hostapi -- "through Claude or ChatGPT" --> mcp

  cmds --> core[("@dipper/core<br/>runCommand")]
  chat --> agent[("@dipper/agent")]
  mcp --> mcpsrv[("@dipper/mcp-server")]
  signin --> cmds
  signin --> chat
  signin --> mcp

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class main,shell,routes top
  class pages,feats,view way
  class prims,api,chatapi,hostapi,nav,charts work
  class cmds,chat,signin,mcp,static way
  class core,agent,mcpsrv out
```

A new thing a page needs from the server is a command in core, called through `api.ts`, never a
new server route. That is why the server is so small: it has one route for every command.

## The client's layers

Each box with its size in lines, not counting tests or stories. The rules on the left are
enforced by `dependency-cruiser.config.js`.

```mermaid
flowchart TB
  routes["routes.tsx<br/>the only file that opens pages"]
  shellL["shell/<br/>top bar, search, chat dock"]
  navL["navigation/<br/>link, route matching, shortcut keys"]

  subgraph pagesL["Pages: 18.4k"]
    direction LR
    pdata["data 6.5k"]
    phealth["data-health 5.3k"]
    psettings["settings 2.5k"]
    pmetrics["metrics 1.5k"]
    phome["home 1.4k"]
    prest["app, apps, hub,<br/>alerts, auth<br/>1.2k together"]
  end

  subgraph featL["Features: 18.0k"]
    direction LR
    chat["chat 11.9k<br/>the chat panel and answers"]
    drafts["drafts 1.1k"]
    library["library 1.4k<br/>apps and hubs lists"]
    appview["app-view 0.6k"]
    appmenu["app-menu 1.0k"]
    smallf["alerts, hubs<br/>0.4k"]
  end

  subgraph primL["Primitives: about 20k"]
    direction LR
    components["components 12.5k<br/>tables, KPIs, tile kinds"]
    data["data 3.0k<br/>formats, clocks, hooks"]
    layout["layout 1.6k<br/>the 12-column grid"]
    inputs["inputs 1.0k"]
    states["states 0.8k<br/>empty, loading, errors"]
    smallp["theme, brand,<br/>navigation, browser<br/>0.6k"]
  end

  vendor["vendor/shadcn 1.1k<br/>copied, lint skips it"]

  chartsL["@dipper/charts: 6.9k<br/>line, bar, scatter, axes"]
  routes --> pagesL --> featL --> primL --> vendor
  shellL --> featL
  shellL --> navL
  pagesL --> navL
  featL --> navL
  components --> chartsL
  data --> chartsL

  r1["pages-are-routes<br/>pages-stay-in-their-folder"] -.- pagesL
  r2["ui-primitives-stay-below-features"] -.- primL
  r3["component-primitives-stay-below-kinds"] -.- components

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  classDef rule fill:#ffffff,stroke:#999999,color:#555555,stroke-dasharray:3 3
  class routes,shellL top
  class pdata,phealth,psettings,pmetrics,phome,prest way
  class chat,drafts,library,appview,appmenu,smallf work
  class components,chartsL,data,layout,inputs,states,smallp base
  class vendor base
  class r1,r2,r3 rule
```

Pages and tiles decide which chart to draw and supply its rows, theme tokens, and formatting.
The chart package owns how marks, scales, axes, and tooltips render and interact.

Two pages, Data and Data health, are 12,000 lines between them, each the size of a small package.
The chat panel is nearly as large as the whole `packages/agent` that runs behind it.

## The server process

`main.ts` starts one process that does everything a stack needs: it opens the stores, starts the
agent, mounts the routes, and runs the timers. A stack has one web server and nothing else that
wakes.

```mermaid
flowchart LR
  main(["main.ts"]) --> stores[("Postgres stores<br/>or memory")]
  main --> agent["The chat agent<br/>chat-agent.ts"]
  main --> srv["server.ts<br/>Express, 127.0.0.1 only"]
  main --> timers["Timers<br/>schedule.ts"]

  srv --> boundary["request-boundary.ts<br/>request IDs, limits"]
  boundary --> person["person.ts<br/>who is asking:<br/>a sign-in, a token, or ?as="]
  person --> routes["commands.ts, chat.ts,<br/>/mcp, view.ts"]
  srv --> signin["sign-in.ts, oauth.ts<br/>Better Auth, invites, email"]
  srv --> client["client.ts<br/>the built client"]

  timers --> alerts["alerts.ts"]
  timers --> routines["routines.ts"]
  timers --> mirror["home-mirror.ts"]
  timers --> usage["usage.ts<br/>nightly rollup"]

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class main top
  class srv,boundary,person,routes,signin,client way
  class agent,timers,alerts,routines,mirror,usage,stores work
```

## A tile on a page

How a chart gets its numbers. Every reply from the server is parsed with a schema before any
component sees it.

```mermaid
sequenceDiagram
  autonumber
  participant T as A tile<br/>components/kinds
  participant H as A data hook<br/>data/use-datasets.ts
  participant A as api.ts
  participant S as commands.ts
  participant C as core runCommand

  T->>H: the datasets this app's tiles need
  H->>A: dataset.run, with the page's inputs
  A->>S: POST /api/commands/dataset.run
  S->>S: who is asking, from the sign-in
  S->>C: runCommand as that person
  C-->>S: an envelope: ok and result, or a failure
  S-->>A: JSON
  A->>A: parse it with a schema from core/browser
  A-->>H: typed rows, or a typed failure
  H-->>T: rows, or a state: loading, empty, an error
  T->>T: draw it with @dipper/charts
```

## How the folders actually lean

The rules keep pages above shared components and keep tile kinds above their primitives. The
route table assembles pages. Pages, the shell, and chat use shared navigation and shortcuts.

```mermaid
flowchart LR
  subgraph feat["Page and shell composition"]
    direction LR
    routesF["routes.tsx"] --> pagesF["pages"]
    pagesF --> shellF["shell"]
    shellF --> chatF["chat"]
    shellF --> draftsF["drafts"]
    shellF --> navF["navigation"]
    chatF --> navF
    draftsF --> navF
  end

  subgraph prim["Dependencies among primitives"]
    direction LR
    layoutP["layout"] --> compP["components"]
    layoutP --> dataP["data"]
    compP --> dataP
    compP --> statesP["states"]
  end

  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  class routesF,shellF,pagesF,chatF,draftsF,navF way
  class compP,layoutP,statesP,dataP base
```

What this says:

- **The route table opens pages.** `routes.tsx` sits beside the browser entry point. The shell
  renders the route it is given, and pages still use the shell's slots and headings.
- **Chat and the shell share navigation.** The shell hosts the chat dock. Both read links, route
  information, and keyboard shortcuts from `navigation/`.
- **The layout assembles tiles.** Both the layout and tiles use the shared app edit contract in
  `data/app-edit.ts`. Error feedback belongs to `states/`, which the components can render.
- **Some tiles compose page services.** The card frame uses page data and chat actions, and
  the driver tree can load splits. Their chart and layout primitives can be used without those
  services.

## Reuse the layers under a page

- Start with `@dipper/charts` for marks, axes, and tooltips. Data and tile components prepare the
  rows and wire the chart into an app.
- Start with `client/data/load.ts` for read state, cancellation, and polling. Pages choose when
  to refresh and group the reads they display.
- Start with `client/navigation/` for links, route information, and shared shortcuts. The route
  table opens pages, and the shell hosts features such as the chat dock.
- Start with `client/chat/chat-routines.ts` for the routine list and actions shown alongside chat.
  It gets the selected conversation from `chat-session.ts` and asks the session to refresh when
  a routine starts a run.
- Start with `client/chat/conversation-watch.ts` for one conversation's event stream and history
  reads. `chat-session.ts` chooses the conversation and handles the first-send handshake.

## Where to start reading the web app

1. `server/main.ts`, then `server/server.ts`: what runs and in what order.
2. `server/commands.ts` and `client/api.ts`: both ends of the one command route.
3. `client/routes.tsx`: every page by its address.
4. One small page end to end, such as `client/pages/alerts/`, then a large one, `pages/home/`.
5. `client/data/use-datasets.ts` and one tile kind in `client/components/kinds/`: how a chart gets
   its rows.
6. `server/chat.ts`, then `client/chat/chat-api.ts`, `conversation-watch.ts`, and `chat-session.ts`:
   the chat stream, history refreshes, and the conversation state they update.

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new folder in
`src/client/` or a new server route, a folder moving between layers, or a loop tied or untied.
