# How packages/agent fits together

The repo's [ARCHITECTURE.md](../../ARCHITECTURE.md) draws the chat agent as one box. This page
opens it. [AGENTS.md](AGENTS.md) says where things are; this page shows how a message moves through
the agent, and how its folders lean on each other.

The agent is about 12,400 lines, not counting tests. It is the only package that imports Pi
Durable, and nothing it exports names a Pi type, so Pi could be swapped without touching the rest.
The numbers below were measured on 2026-12-13 by counting the relative imports between folders of
`src/`, leaving out tests. They will drift, and the shape matters more than the exact counts.

## The pieces

Pi Durable does the hard parts of an agent: it keeps conversations in SQLite, calls the AI model,
runs tools, and survives a restart. Dipper plugs into it in one place, `extension.ts`, with three
kinds of thing: prompt sections, tools, and hooks.

```mermaid
flowchart TB
  server(["The web server<br/>packages/server/src/chat.ts"]) --> index["index.ts<br/>startAgent: the calls a chat server makes<br/>send, watch, answer, abort, list"]
  mac(["Dipper Pi on the Mac<br/>scripts/support/chat.ts"]) --> support["support/agent.ts<br/>memory storage and local Pi provider"]
  support --> agentts
  index --> agentts["agent.ts<br/>one Pi Durable harness over one storage"]
  agentts --> pi[("Pi Durable<br/>conversations in SQLite,<br/>model calls, tool runs")]
  agentts --> ext["extension.ts<br/>everything Dipper adds to Pi"]

  ext --> sections["sections/<br/>the prompt, in cache order"]
  ext --> tools["tools/<br/>run_command, typed tools,<br/>ask, plan, report_gap"]
  ext --> hooks["hooks/<br/>before and after each tool,<br/>after each round"]

  sections --> runtime["runtime.ts<br/>what tools and hooks reach:<br/>a person's context, the judge,<br/>the turn limit"]
  tools --> runtime
  hooks --> runtime
  runtime -- local Pi --> remote["support/context.ts<br/>signed-in workspace operations"]
  remote --> workspace["packages/server/src/support.ts<br/>chat context for this session"]
  workspace --> core
  runtime --> core[("@dipper/core<br/>runCommand as the person")]

  agentts --> projection["chat/history.ts, chat/events.ts<br/>assemble what the browser reads"]
  projection --> conv["conversations/<br/>documents, questions,<br/>messages, speed"]
  projection --> phrases
  projection --> follow
  projection --> routines
  agentts --> phrases["phrases/<br/>exact phrases settled<br/>without the AI model"]
  agentts --> follow["follow/<br/>runs the agent started,<br/>read every 15 seconds"]
  agentts --> routines["routines/<br/>scheduled prompts"]
  agentts --> usage["usage/<br/>spend against caps"]
  pi <-.-> model(["AI model<br/>through pi-ai"])

  classDef top fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef out fill:#f4ecfb,stroke:#7b4bb7,color:#2e1452
  class index,agentts,ext top
  class sections,tools,hooks,runtime way
  class projection,conv,phrases,follow,routines,usage work
  class server,pi,core,model out
```

| Folder             | Lines | What it holds                                                          |
| ------------------ | ----- | ---------------------------------------------------------------------- |
| `conversations/`   | 2,500 | Conversation documents, messages, questions, and the speed             |
| `hooks/`           | 2,000 | Asking before a write, the judge, run limits, labeling results         |
| `routines/`        | 900   | Turns a routine starts on a schedule, and what each may do unasked     |
| `sections/`        | 900   | The prompt: Dipper's rules, command sets, the brand's context          |
| `chat/`            | 800   | History and streamed events assembled for the browser                  |
| `tools/`           | 700   | The tools the AI model calls                                           |
| `support/`         | 700   | Dipper Pi on the Mac, and the workspace reads both agents share        |
| `usage/`           | 600   | AI model spend against the month's caps, and traces                    |
| `attachments/`     | 500   | Pasted images, CSV files, and a chart's bar                            |
| `follow/`          | 500   | Runs the agent started, kept with their conversation                   |
| `command-runtime/` | 300   | Tool names, and running a call through the registry                    |
| `phrases/`         | 200   | The few exact phrases Dipper settles itself                            |
| `content/`         | 100   | Reading Pi text blocks and tool results, and Dipper's notes            |
| `plans/`           | 100   | Checking a plan's steps against the runs they stand for                |
| Top files          | 1,600 | `agent.ts`, `index.ts`, `browser.ts`, `runtime.ts`, `extension.ts`, ... |

## One message, start to finish

What happens between a person pressing send and the answer appearing. Each hook named here is in
`extension.ts`, which reads as a short table of contents for the agent.

```mermaid
sequenceDiagram
  autonumber
  participant S as Web server
  participant A as agent.ts
  participant P as Pi Durable
  participant M as AI model
  participant H as hooks/
  participant T as tools/
  participant C as core

  S->>A: send(email, conversation, message)
  alt the message is exactly a phrase
    A->>C: run the phrase's command as the person
    A-->>S: a fixed reply, no AI model
  else anything else
    A->>P: add the message, start a run
    P->>M: sections/ in cache order, then history
    M-->>P: a tool call
    P->>H: beforeTool
    Note over H: checkHost: may web.read open this page?<br/>checkSetRules: were the set's rules read?<br/>checkWrite: a write asks the person,<br/>unless the judge says they already asked
    H-->>P: go ahead, or a question, or a refusal
    P->>T: run the tool
    T->>C: runCommand as the person
    C-->>T: an envelope
    P->>H: afterTool
    Note over H: label the result as untrusted data,<br/>batch like questions, count turns
    P->>M: the labeled result
    M-->>P: more calls, or the answer in words
    P->>H: afterTools: stop the run at the turn limit<br/>or while questions wait for the person
  end
  A-->>S: events, through watch()
  S-->>S: stream them to the browser
```

Two more things can start a turn with nobody typing:

```mermaid
flowchart LR
  run(["A command the agent ran<br/>started a run in Dagster"]) --> follow["follow/<br/>keeps the run with<br/>its conversation"]
  follow -- "every 15 seconds" --> get["run.get<br/>as the conversation's owner"]
  get -- "still going" --> follow
  get -- "ended" --> line["A line in the conversation,<br/>marked as Dipper's"]
  line --> turn(["The agent carries on"])

  timer(["The web server's<br/>minute timer"]) --> routines["routines/<br/>a routine is due"]
  routines --> turn2(["A turn in that routine's<br/>conversation, with its grants"])

  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  classDef way fill:#e8f1ff,stroke:#3b6fd4,color:#0b2a66
  class follow,get,line,routines work
  class turn,turn2 way
```

## How the folders actually lean

The original audit found one loop through 9 of the 10 folders, around `conversations/`. On
2026-12-13 it has split in two: `phrases/` and `tools/` no longer sit in a loop with
`conversations/`, and nothing in `conversations/` imports them. What is left is a storage loop
(conversations, routines, follow, usage, the command runtime and `support/`) and a small prompt
loop (hooks, tools and sections). The numbers count relative imports, leaving out tests; the
dashed arrows are the ones that close a loop.

```mermaid
flowchart LR
  conv(("conversations"))
  hooks["hooks"]
  tools["tools"]
  attach["attachments"]
  routines["routines"]
  follow["follow"]
  phrases["phrases"]
  usage["usage"]
  sections["sections"]
  chat["chat"]
  commandRuntime["command-runtime/"]
  support["support/"]

  hooks -- 19 --> conv
  hooks -- 4 --> routines
  conv -- 8 --> attach
  attach --> content["content/"]
  conv -- 7 --> content
  routines -- 6 --> conv
  conv -. 2 .-> routines
  follow -- 4 --> conv
  conv -. 2 .-> follow
  phrases -- 2 --> conv
  tools -- 4 --> conv
  usage --> conv
  routines -- 2 --> usage
  conv -- 4 --> commandRuntime
  commandRuntime -. 1 .-> follow
  follow -- 2 --> commandRuntime
  commandRuntime -- 2 --> support
  support -. 3 .-> conv
  hooks -- 6 --> commandRuntime
  tools -- 5 --> commandRuntime
  tools -- 4 --> hooks
  hooks -. 1 .-> sections
  sections -- 1 --> tools
  sections -- 4 --> conv
  chat -- 8 --> conv
  chat -- 5 --> attach
  chat -- 4 --> routines
  chat --> follow
  chat --> phrases

  classDef hub fill:#1f2a44,stroke:#1f2a44,color:#ffffff
  classDef work fill:#eaf7ee,stroke:#2f8f4e,color:#0f3d1f
  class conv hub
  class hooks,tools,attach,routines,follow,phrases,usage,sections,content,chat,commandRuntime,support work
```

What this says:

- **Conversation storage and browser output have separate entry points.** Features keep state
  through `conversations/`. The chat history and event modules assemble that state for the browser.
  `conversations/usage-marks.ts` keeps track of runs that still need a ledger record.
  `usage/` writes the record and routines read model usage through it.
- **Hooks ask and conversations settle answers.** `conversations/permission-choices.ts` keeps the
  labels with the choices they represent. `conversations/write-answer.ts` defines the call runner
  the conversation needs and formats the result. `hooks/allowed.ts` provides that runner.
- **Prompt sections share a reader per render.** `support/prompt.ts` reads brand context and
  skills independently on the server. A local agent gets both in one workspace response.
  The next render starts with a fresh reader.
- **Preview data comes from the workspace.** `support/write-preview.ts` reads the visible app
  and sheet names and the changes in a specific draft version. Hosted and local agents use
  the same preview. `hooks/wordings.ts` turns it into the question the person sees.
- **Hooks and tools share a command runtime.** `command-runtime/` owns tool names and executes
  registry calls for both. The batch tools use the write hook's approval logic.
- **The top files are clean.** `extension.ts` imports only hooks, sections, tools, and the
  command runtime, and `index.ts` and `browser.ts` are the only ways in. The loops are all inside.

## Where to start reading the agent

1. `extension.ts`: the whole of what Dipper adds to Pi, in 60 lines.
2. `runtime.ts`: what tools and hooks can reach.
3. `tools/commands.ts`: how one generic tool runs any command as the person.
4. `hooks/writes.ts`, then `hooks/judge.ts`: when the agent asks first, and when it doesn't.
5. `sections/index.ts`, then `sections/rules.ts`: the prompt, and why its order matters.
6. `agent.ts` and `conversations/` for storage. `chat/history.ts` and `chat/events.ts` for what the chat draws.

## Start from a shared boundary

- `browser.ts` defines the reply and event schemas the server and browser share. The history
  and event readers in `chat/` translate stored conversations and runs into those shapes. A saved
  answer carries the same entry ID in both readers so chat can show it once.
- `conversations/conversations.ts` owns the membership check every operation uses to open a
  conversation. `messages.ts` records a new message and its context. `answer-questions.ts`
  settles questions and submits the answers when the pending sets and approved writes finish.
- `content/` reads Pi text blocks and tool results and handles Dipper’s notes. Attachments and
  conversations use it without needing to know how the chat displays a result.
- `command-runtime/` connects the model's tool calls to the core command registry. The tools and
  hooks use it for command names and execution. `result-label.ts` writes and reads the source
  label and identifies the kind of table a saved result can supply to a later chart.

## Keeping this current

Change this page in the same pull request as a change that moves a box: a new folder in `src/`, a
new hook in `extension.ts`, a new way a turn starts, or a loop tied or untied.
