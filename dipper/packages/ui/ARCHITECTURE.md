# How packages/ui fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws the web app as two boxes, the web client
and the web server. This page opens the client, and
[packages/server/ARCHITECTURE.md](../server/ARCHITECTURE.md) opens the server.
[AGENTS.md](AGENTS.md) says where things are and how to build a screen; this page shows how the
parts lean on each other.

`packages/ui` is the client, in React. The server that serves it is its own package,
`packages/server`, and chart primitives live in the browser-only `@dipper/charts` package.

## Web app and MCP view entry points

- **Web app.** [index.html](index.html) loads [main.tsx](src/client/main.tsx). While that code
  downloads, a script in its head, written by [page-start.ts](src/client/browser/page-start.ts) and
  added by [vite.config.ts](vite.config.ts), asks for the address's page code and first reads.
  [api.ts](src/client/api.ts) lets the page take each answer once. From then until the body
  arrives, the page can cancel the original request and its usual timeout applies.
  [early-reads.ts](src/client/browser/early-reads.ts) stops any requests still unclaimed five
  seconds after the client starts.
  On phones, `Root` shows the [pond notice](src/client/states/bigger-screen.tsx) without requesting a session,
  except at `/connect` and `/connect/allow`. This uses the browser's device identification, not
  window width or touch input, so tablets and narrow desktop windows keep the app.
  Once `Root` has the session, `Page` checks [authPage](src/client/routes.tsx) for a sign-in or consent page.
  Otherwise [Shell](src/client/shell/shell.tsx) matches the address against `appRoutes` and
  renders the page.
- **MCP view.** [view.html](view.html) loads [view/main.ts](src/client/view/main.ts).
  [startView](src/client/view/view.tsx) connects to the host that displays the result.
  [host-api.ts](src/client/host-api.ts) asks that host to call Dipper's MCP tools and passes
  the cancellation signal when a view stops using a dataset. Both transports build dataset
  inputs and check the returned rows with [data-reads.ts](src/client/data-reads.ts).
  Only the web app asks for drafts.

Both browser entry points import core only from `@dipper/core/browser`. The server uses
`@dipper/core`, `@dipper/agent`, and `@dipper/mcp-server`.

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
    prims --> api["api.ts<br/>fetch and EventSource"]
    feats --> chatapi["chat/chat-api.ts"] --> api
    view["view/main.ts<br/>embedded MCP view"] --> hostapi["host-api.ts"]
  end

  subgraph server["The web server: packages/server"]
    direction TB
    cmds["commands.ts<br/>POST /api/commands/:name"]
    chat["chat.ts<br/>/api/chat/...<br/>events as a stream"]
    signin["sign-in.ts, person.ts<br/>Better Auth, who is asking"]
    mcp["/mcp"]
    static["client.ts<br/>serves the built client"]
  end

  prims --> charts["@dipper/charts<br/>scales, axes, marks, tooltips"]
  api -- "commands" --> cmds
  api -- "chat requests" --> chat
  chat -.->|server-sent events| api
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

For a new page operation, add a command in core. The web app's [api.ts](src/client/api.ts)
posts it to the shared [command route](../server/src/commands.ts).

## The client's layers

The dashed rules are enforced by `dependency-cruiser.config.js`.

```mermaid
flowchart TB
  routes["routes.tsx<br/>the only file that opens pages"]
  shellL["shell/<br/>top bar, search, chat dock"]
  navL["navigation/<br/>link, route matching, shortcut keys"]

  pagesL["pages/<br/>one folder per page"]

  subgraph featL["Features"]
    direction LR
    chat["chat<br/>the chat panel and answers"]
    drafts["drafts"]
    library["library<br/>apps and hubs lists"]
    appview["app-view, app-menu"]
    customapp["custom-app,<br/>workbook"]
    smallf["alerts, hubs"]
  end

  subgraph primL["Primitives"]
    direction LR
    components["components<br/>tables, KPIs, tile kinds"]
    data["data<br/>formats, clocks, hooks"]
    layout["layout<br/>the 12-column grid"]
    inputs["inputs"]
    states["states<br/>empty, loading, errors"]
    smallp["theme, brand, browser"]
  end

  vendor["vendor/shadcn<br/>copied, lint skips it"]

  chartsL["@dipper/charts<br/>line, bar, scatter, axes"]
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
  class pagesL way
  class chat,drafts,library,appview,customapp,smallf work
  class components,chartsL,data,layout,inputs,states,smallp base
  class vendor base
  class r1,r2,r3 rule
```

Pages and tiles decide which chart to draw and supply its rows, theme tokens, and formatting.
The chart package owns how marks, scales, axes, and tooltips render and interact.

## A tile on a page

In [AppView](src/client/app-view/app-view.tsx), `useAppPage` calls
[useDatasets](src/client/data/use-datasets.ts) once for the grid so tiles can share a read.
In [layout.tsx](src/client/layout/layout.tsx), `Drawn` uses `tileDatasets` to select one
tile's reads. The selection stays the same when an unrelated dataset finishes loading.

```mermaid
sequenceDiagram
  autonumber
  participant P as AppView
  participant H as A data hook<br/>data/use-datasets.ts
  participant A as api.ts
  participant S as commands.ts
  participant C as core runCommand
  participant T as A grid tile<br/>layout.tsx

  P->>H: app and current inputs
  H->>A: dataset.run, with the page's inputs
  A->>S: POST /api/commands/dataset.run
  S->>S: who is asking, from the sign-in
  S->>C: runCommand as that person
  C-->>S: an envelope: ok and result, or a failure
  S-->>A: JSON
  A->>A: parse it with a schema from core/browser
  A-->>H: typed rows, or a typed failure
  H-->>P: read states by dataset
  P-->>T: page data through the layout
  T->>T: select this tile's reads and draw its component
```

## How the folders lean on each other

The rules keep pages above shared components and keep tile kinds above their primitives. The
route table assembles pages. Pages, the shell, and chat use shared navigation and shortcuts.

```mermaid
flowchart LR
  subgraph feat["Page and shell composition"]
    direction LR
    routesF["routes.tsx"] --> pagesF["pages"]
    pagesF --> shellF["shell"]
    pagesF --> customF["custom-app"]
    customF --> draftsF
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
    compP --> inputsP["inputs"]
    inputsP --> dataP
    compP --> statesP["states"]
  end

  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef base fill:#fff7e6,stroke:#d4a017,color:#3d2c00
  class routesF,shellF,pagesF,customF,chatF,draftsF,navF way
  class compP,layoutP,statesP,dataP,inputsP base
```

What this says:

- **The route table opens pages.** `routes.tsx` sits beside the browser entry point. The shell
  renders the route it is given, and pages still use the shell's slots and headings.
- **Chat and the shell share navigation.** The shell hosts the chat dock. Both read links, route
  information, and keyboard shortcuts from `navigation/`.
- **Name scoring is shared.** Chat, search, Apps, and Metrics use core's `library/name-score.ts`.
  Chat ranks names it already matched. The other three also try one spelling correction.
- **The layout assembles tiles.** Both the layout and tiles use the shared app edit contract in
  `data/app-edit.ts`. Error feedback belongs to `states/`, which the components can render.
- **Shared parts lean one way.** `custom-app/` uses `drafts/` and `components/`, `drafts/` uses
  `components/`, and `components/` uses `inputs/`. None of them imports back. What the frames of
  custom apps and custom components share is below them all: their errors and keys in
  `browser/sandbox-events.ts`, and in `custom-code/` the calls their code makes to Dipper. A card's calls are first held to its own `capabilities`, in
  `components/kinds/custom/card-requests.ts`.
- **Some tiles compose page services.** The card frame uses page data and chat actions, and
  the driver tree can load splits. Their chart and layout primitives can be used without those
  services.

## Reuse the layers under a page

- [@dipper/charts](../charts/) draws marks, axes, and tooltips. Data and tile components prepare
  the rows and wire the chart into an app.
- [load.ts](src/client/data/load.ts) handles read state, cancellation, and polling. Pages choose
  when to refresh and group the reads they display.
- [navigation/](src/client/navigation/) provides links, route matching, and shared shortcuts.
- [chat-routines.ts](src/client/chat/chat-routines.ts) manages the routine list and actions
  alongside chat. It gets the selected conversation from `chat-session.ts` and asks the session
  to refresh when a routine starts a run.

## Where to start reading the web app

- **Find a page** by address in [routes.tsx](src/client/routes.tsx). For a small example, follow
  `/routines` to [RoutinesPage](src/client/pages/routines/routines.tsx).
- **Open an app** by following `/apps/:id` to [AppPage](src/client/pages/app/app-page.tsx).
  [OpenedApp](src/client/pages/app/opened-app.tsx) handles published apps and drafts. For a
  spreadsheet, follow [WorkbookPage](src/client/workbook/page.tsx). For a grid, follow
  [the path to a tile](#a-tile-on-a-page) and its [component kind](src/client/components/kinds/index.ts).
- **Follow a conversation** from [chat-session.ts](src/client/chat/chat-session.ts), which
  selects the conversation and coordinates the first send. [watchConversation](src/client/chat/conversation-watch.ts)
  reads the history, watches events, and refreshes it. [kept-conversations.ts](src/client/chat/kept-conversations.ts)
  keeps the ones already read, so they show at once while they are read again. [chat-api.ts](src/client/chat/chat-api.ts) uses
  `callRoute` and `watchRoute` in [api.ts](src/client/api.ts) to reach the
  [chat routes](../server/src/chat.ts). [panel.tsx](src/client/chat/panel.tsx) puts the
  same composer and [transcript](src/client/chat/transcript.tsx) in the chat panel and Inbox.
  [rows.ts](src/client/chat/rows.ts) combines saved messages and live events for the transcript.
- **Trace a request on the server** in the [server map](../server/ARCHITECTURE.md).

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new folder in
`src/client/`, a folder moving between layers, or a loop tied or untied.
