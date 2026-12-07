# How packages/server fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws the web app as two boxes, the web client
and the web server. This page opens the server, and
[packages/ui/ARCHITECTURE.md](../ui/ARCHITECTURE.md) opens the client and shows the routes the
browser calls. [AGENTS.md](AGENTS.md) says where things are.

The server is about 2,900 lines of Node. It reaches Dipper only through `@dipper/core`,
`@dipper/agent`, and `@dipper/mcp-server`, and it imports nothing from the client. It serves the
client's files from `packages/ui` by their path.

## One process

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

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new server route, a new
timer, or a new store.
