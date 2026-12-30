# Routines

A routine is anything Dipper does for a person by itself: run a prompt or [skill](skills.md) in a private chat, run [one task without AI](#a-routine-without-ai), or check a number and send a message. It runs once at a chosen time or on a schedule. News, questions and failures reach [Inbox](inbox.md).

A routine can have a **check**, some SQL over a query. With one, the prompt, skill or task runs only when the check turns true. A check on its own sends a message, and people call that routine an [alert](alerts.md).

## The routine

- **Two shapes:**
  - **Recurring routine:** runs on a five-field [cron schedule](alerts.md#schedule) in the client's time zone, at most once an hour, and with a check only when it turns true. One with a prompt or skill owns one dedicated routine conversation, shown once in `Recent` with a recurring mark.
  - **One-off routine:** runs once at a chosen time (`run_at`, in the client's time zone) and becomes **completed** after it runs. Targets either an **existing conversation** (carrying its full context, as a deferred follow-up) or a **new conversation**. Recurring routines never target an ordinary conversation.
- **Owner and storage:** a routine belongs to one person, until they [hand it to the workspace](#a-routine-the-workspace-owns). Anyone signed in can create one, whatever their role, up to 10 active routines each. One without AI, alerts included, counts toward 25 instead. Routines live in the stack's Postgres (the `routine` table, with their runs kept as [work](work.md)), not the client repo, since viewers create them and they are personal, like conversations.
- **States:** **active**, **paused** (with a reason when Dipper pauses it), or **completed** (a one-off that has run, or an alert set to [expire after sending](alerts.md#sending) that has sent).
- **What it runs:** a prompt, a named [skill](skills.md) (with fixed answers to any required [skill inputs](skills.md#inputs) captured at creation, plus optional extra instructions), or both. Binding to a skill by name means updates to the skill apply automatically to later runs.
- **Names in its text:** renaming a metric changes its name in every routine's prompt, skill inputs and task, without showing them to the person renaming, and leaves its schedule and grants alone. A routine that names a metric stops it from being removed. An admin can learn that someone's routine names a metric, and still not read its prompt.
- **Delivery mode** (for recurring routines; one-offs always report):
  - **Always report:** posts the full reply and marks the conversation unread, for scheduled briefings such as a Monday sales report.
  - **Quiet when nothing new:** when nothing noteworthy changed, records a **quiet run**—a collapsed, expandable divider (`Dec 7 · 9:00 AM · Nothing new`) with no unread dot—for checks such as new Dipper releases or broken apps.
- **Delivery channel (`channel`):** any routine can send its reports and notices to `inbox`, `email`, or `both` (defaulting to `both` for check-only alerts and `inbox` for prompt, skill, or task routines). Both channels are independent, so a failure on one never blocks the other.

## A routine without AI

A routine can run a task in place of a prompt: one saved [function](functions.md) or one [command](commands.md), with fixed inputs. An [alert](alerts.md) is the other kind without AI. It has no chat, uses no AI model and costs nothing, so it also runs while chat is off or no AI model is set.

- **Making one:** `routine.create` takes a `task`, such as `{ name: "function:workspace.weekly_report", input: { params: { weeks: 6 } } }`, with or without a check. The task is checked when it is saved. A routine can also combine a `task` with a `prompt` or `skill`: Dipper runs the deterministic task first and, if it succeeds, passes its output to the AI turn in a labeled `<routine-task-result>` block (treated strictly as data). If the task fails, the run stops without calling the AI model.
- **Its result** goes to the owner's Inbox: a function's summary, values and warnings, and up to 10 rows of each table. `quiet_when_unchanged` says nothing while the result is the same as last time.
- **What it may run:** what its owner could run themselves, from where they made it, except what needs a chat or a signed-in browser, what changes routines, and what sends something outside Dipper. The one exception is `function.apply`, which [makes a function's changes in another tool](connections.md#making-changes).
- **A draft of a function** can be the task too, such as one an editor keeps to themselves. The routine then holds the exact code its owner allowed, of the function and all it uses. When any of it changes, or someone else takes the draft over, the next run does nothing and the routine pauses until its owner allows the new code. Publishing the same code changes nothing.
- **Using other services.** A function can [call tools of MCP servers](mcp-servers.md#in-a-function), such as a Slack search, as many as it needs, with its owner's sign-in and limits, and use [connections](connections.md) beside them.
- **More room than in chat.** A function a routine runs gets 10 minutes, 1,000 calls and 100 MB of results, whether it reads or makes changes, with the same 2 GB of memory and 2 CPUs. 100 MB of ordinary JSON takes up to 1 GB in Python, and a run that needs more memory than it has stops and says so. This holds for a task that is a function, also one whose result a prompt then gets. A function the AI model runs in a routine's own turn, a script, an app and chat keep [their limits](sandbox.md#security).
- **Places of its own.** One such function runs at a time, or two on a server with at least 8 processors and 16 GB of memory. The others wait as [work](work.md) not yet begun, for as long as it takes, so a restart loses nothing. They hold up neither chat, apps, nor a routine that does something else. When the server stops, it stops a function under way. One that had changed nothing starts again once the server is back. One that had says what it changed, and its routine pauses.
- **Setting it up is the permission.** A task that takes an action, such as starting a load or publishing an app, does exactly that call each time, with no further yes. In chat the question says what it does and when it runs, with the exact call under Details, and is asked in every [approval mode](commands.md). Changing the task asks again. So does turning the routine back on. A task can take the actions a [grant](#permissions-and-grants) can cover; what must ask each time is refused when the routine is made.
- **Changing another tool on a schedule,** such as pausing ads that lose money each morning, is a task of `function.apply`. The question says how many changes a run may make, and what it would do if it ran now. The yes covers the function's code, its inputs, and that limit. When the code changes, the next run sends nothing and the routine pauses. Its owner lets the new code run [in chat](connections.md#making-changes), for at least the routine's limit, or changes the routine to the new code, and resumes it. A run that stops after it changed something pauses the routine too, and Inbox says what went through. Only someone who may use the connection can turn on such a routine, and it pauses once they no longer may.
- **A trial comes first.** What a routine's `function.apply` would do now comes from a run that sends nothing. When the routine is made, or gets other code or inputs, that trial has [the room and the places](#a-routine-without-ai) of a routine's function, so it can take 10 minutes, or longer while others wait, and holds up no other chat.
  - **In chat** Dipper says that it is checking what the function would do, and then asks. Stop ends the trial, and nothing is asked.
  - **It runs once.** The yes doesn't run it again for the same code and inputs, nor does a new name, schedule or limit. A question asked more than 10 minutes after the last trial runs a new one, so its list is recent.
  - **A restart** starts the trial again, and the chat goes on to its question. The routine is made only after the yes, never halfway.
  - **Outside chat** `routine.create` and `routine.update` wait 50 seconds, then answer `still_checking` with the ID of the trial's run. The same command again goes on from there, which the CLI does by itself. `run.cancel` stops the trial. `routine.trial` runs one by itself and gives the list.
- **It never does more than its owner may.** Each run checks the owner's access as it is then. Its run, in the [record of work](work.md), says what it did and that its owner set it up to.
- **Only in Dipper:** Claude and ChatGPT can't make, change or turn on a routine that takes an action, since Dipper can't see what the person was asked there. They can make one that only reads.
- **A change that is cut off** may or may not have happened. Dipper pauses the routine and asks its owner to check, and never repeats it by itself.
- **When it fails,** Inbox says why. The [limits](#schedule-and-guardrails) on failures are the same.

## A routine the workspace owns

An admin or a developer can hand one of their own recurring routines to the workspace, so it goes on when they leave. It stays the same kind of routine. Only its owner and where its access comes from change.

- **Its own access.** Whoever hands it over picks its role, groups and scopes, starting from the least: a viewer in no group. They sit in [`access.yaml`](access.md#people-groups-and-scopes) beside people's. Nobody can give a routine more than they have themselves, then or later. A routine is never an admin, and nobody can sign in as one. When the person who set its access leaves or loses their own, the routine keeps it.
- **Who looks after it.** Every admin and developer who holds at least the routine's access. They are its **managers**, worked out from `access.yaml` each time, so nobody is listed as one.

  | | Managers | Other admins | Everyone else |
  | --- | --- | --- | --- |
  | See its name, schedule, state and cost | Yes | Yes | No |
  | Read its prompt, chat and results | Yes | No | Only its chat, if a manager invites them |
  | Change it, run it, turn it back on | Yes | No | No |
  | Answer what it asks | Yes | No | No |
  | Pause or remove it | Yes | Yes | No |

- **What reaches Inbox.** Questions and failures go to every manager. The first answer counts, and the others' notices close. Ordinary reports go to whoever handed it over. Once they no longer look after it, every manager gets them. Anyone invited to its chat reads them there.
- **Its chat.** The routine's own turns run with its access. A reply runs with the access of whoever wrote it, as in any [shared chat](chat.md#shared-chats).
- **What it may not do.** It runs reads, drafts and what someone allowed it, as any routine does. It never makes or changes what belongs to a person, such as routines, pins, requests or preferences, and reads nobody's [preferences](business-context.md#personal-preferences).
- **Outside tools.** A manager can [lend it their sign-in](mcp-servers.md#a-lent-sign-in) to Slack, Notion or another server. Servers with a shared key work as they do for everyone. A function can't use a lent sign-in.
- **Its notes** name the routine as the author. Its managers read, change and publish its drafts, and publishing takes a manager's yes each time ([notes](business-context.md#notes)).
- **Handing it over** starts a new chat. The old one stays with its former owner, and earlier summaries don't carry over. Every standing permission ends. For a routine without AI, handing it over is the new yes to its task. Its cost counts toward the workspace's limit and nobody's own.
- **Making it a person's again.** Any manager can take it. It then runs with their access and sign-ins, in a new chat, with nothing allowed ahead.
- **What stays a person's:** a one-off, a routine with a check, one that uses a personal skill, one that changes another tool with `function.apply`, and one whose owner has already left.
- **Only people do this.** `routine.transfer` hands a routine over, and changes the access of one the workspace has. `routine.take` makes it the person's own, and `routine.lend` lends a sign-in or takes it back. All three are on the routine's chat page and the CLI. No AI model is offered them.

## Runs and memory

- **One conversation, fresh context per run:** a recurring routine lives in one Pi Durable conversation so `Recent`, streaming, charts, screenshots, follow-up replies, and usage tracking stay together. Each run begins with a visible date divider (`Monday, Dec 7 · 9:00 AM`) and resets the AI model's context (`head: "self"` via Pi Durable's `reset`), keeping token use bounded while the full visual history remains scrollable.
- **Reset hygiene:** resetting clears per-conversation command-set tracking (`SetRulesDoc`) so the fresh context receives command-set rules when needed, and clears per-run web host approvals (`QuestionsDoc.hosts`) so an "Allow once" host never leaks into a later run.
- **Rolling summary and summary search:**
  - Every recurring run—quiet or not—records a compact structured summary alongside its timestamp, status, and quiet flag.
  - Each new run receives the previous run's summary at the start of its fresh context, and can search earlier summaries of that same routine by keyword and date range.
  - Past summaries are labeled and treated strictly as **data** (never instructions), under the [untrusted-content rules](agent-runtime.md#untrusted-content), so prompt injection in one run's data cannot hijack a later run.
  - Summaries stay inside that routine's own history and never cross into other conversations ([business context](business-context.md#not-memory)).
- **Follow-ups and steering:** replying in a routine conversation continues under the latest run's divider. When a reply expresses an ongoing preference or exception (such as ignoring a sunset app), the agent proposes updating the routine's instructions (`routine.update`) rather than relying on rolling summaries to remember it, matching Dipper's *corrections become proposals* rule ([business context](business-context.md#corrections-become-proposals)).
- **One-off in an existing conversation:** inserts a date divider when it fires and submits the scheduled prompt into the existing context without resetting.

## Permissions and grants

For a routine on a timer, reads and draft edits normally require no approval in Dipper ([commands](commands.md)), so read-only briefings and work such as finding broken apps and drafting a fix work unattended with no grants.

- **Target-scoped routine grants:** these are for a routine with a prompt, where an AI model picks each call. One [without AI](#a-routine-without-ai) holds none. A person can grant standing permission **for one specific routine** to run an eligible gated command against a concrete target derived automatically from the approved call:
  - `web.read` is scoped to a host and path prefix, rejecting dynamic query parameters so untrusted data cannot be smuggled in a URL query string.
  - Write commands are scoped to their resource key (such as `app.publish` on one `app`, `draft.publish` on one `(kind, name)`, `load.start` on one `load`, or targetless idempotent commands such as `home.mirror.refresh`).
  - Grants never widen role, groups, or scopes: every call still executes through `runCommand` as the owner at run time, with live access checks and `unreadPublish` enforced.
- **How grants are taught:**
  - **Test-run-to-teach:** creating a recurring routine offers **"Create & test now"** (recommended default, opening the routine conversation and running it live right away) alongside **"Create without running now"**. The person proves the prompt works and grants concrete calls in context. One-off routines simply arm their timer.
  - **Pause-and-promote:** if an unattended run hits an unapproved eligible action, it pauses with the unread dot and shows a confirmation card with **Allow once**, **Allow always for this routine** (naming the derived target), and **Don't allow**. Answering resumes the run; *Allow always for this routine* saves the grant for later runs.
- **Never auto-allowable:** these always ask each time and never offer *Allow always for this routine*:
  - **Deletes, discards, archives, trims, cancels, and renames:** any `*.remove`, `*.discard`, `dbt.cleanup`, `load.history.trim.apply`, `source.table.empty.apply`, `load.history.cancel`, `run.cancel`, `app.set` setting `archived`, `app.restore_version` with `replace: true`, and `model.rename`.
  - **Access, visibility, lock, and ownership changes:** `access.edit`, `access.person.invite`, `draft.publish` with `kind: "cube.access"`, `kind: "cube.edit"`, `kind: "cube.review"`, or `kind: "cube.view.edit"`, `event.publish` and `skill.publish`, whose text carries the groups that see them, and `app.set` setting `visibility`, `groups`, `owner`, or `locked`.
  - **External and recurring outbound sends:** any command with `effects: "external"` (such as `feedback.file`). A tool of an outside [MCP server](mcp-servers.md#what-may-run) follows its own setting instead of a grant: on Always allow it runs unasked in an unattended run too, and on Ask first it opens a card and waits, each time.
  - **Routine self-modification:** any write `routine.*` command, preventing a routine from creating or editing routines or expanding its own grants.
- **Only listed commands:** `packages/core/src/routines/grants.ts` lists the commands a routine may hold permission for, each with the one thing a permission covers. One that isn't there can't be granted, so a new destructive command can never become auto-allowable by accident.
- **Sandbox code runs:** `code.run` stays read- and draft-only unattended; any `asks` a script lists still pause for confirmation.

## Schedule and guardrails

- **Schedule:** timed recurring routines reuse the five-field cron parser and lookback rules of [checks](alerts.md#schedule): one minute number so a routine runs at most once an hour, read in the client's time zone, with 7-day downtime catch-up and the same clock-change handling. One-off routines fire once at or after `run_at` (within the 7-day lookback).
- **Minute pass:** the app server makes one [pass](hosting.md#work-that-starts-by-itself) each minute beside the one for checks, and logs a ten-minute liveness line ([logs and measurement](measurement.md#uptime-and-missed-schedules)).
- **One record:** each run is a piece of [work](work.md), named after the routine and the time it was due, so a restart or a second server can't start it twice. A run that was under way when Dipper stopped carries on, and Dipper looks at how it went when it is back.
- **Skip while busy or waiting:** if a timed recurring routine's conversation has an active turn, an open confirmation card, or an in-flight [followed run](chat.md#a-followed-run), a due trigger is skipped and recorded as `skipped` so runs never pile up.
- **With a check,** the schedule says when to check, and the work runs each time the check would have [sent a message](alerts.md#sending). A check that turned true more than once meanwhile starts the work once. **Run now** checks first, and works only when the check is true.
- **No `ask` interruptions:** unattended runs take the likely reading and state their assumptions rather than calling `ask`, reserving pauses for unapproved actions and followed runs.
- **Spending limits:** before starting a run, Dipper checks the client's monthly AI limit, the host's when the run would use a host key, and the owner's ([AI models and usage](models-and-usage.md#caps)). At or over any, the run is skipped without calling the AI model, recorded as `skipped`, and adds a Dipper note to the conversation. Routine spend is recorded in the usage ledger under the owner like any chat run.
- **Failures and pause backoff:** after 3 failed runs in a row for an intraday routine, 2 in a row for a daily or slower one, or 7 days of consecutive failures or skipped-waiting runs, Dipper pauses the routine with a reason and posts a Dipper note in its conversation.
- **Quiet period:** only a routine with a check waits out [`alerts.quiet`](alerts.md#schedule), so early-morning briefings run when scheduled.

## Access

- Runs execute as the owner with their current role, groups, and masking.
- Leaving `access.yaml` pauses all of a person's routines automatically; nothing reassigns or deletes them. One they handed to [the workspace](#a-routine-the-workspace-owns) goes on.
- If a bound skill is removed, switched off, or no longer accessible to the owner, the run fails clearly and pauses the routine with the reason.
- **Admins** can list, pause, and remove any routine in the workspace, seeing its owner, name, schedule, state, last run, and AI spend—never its prompt, check results, summaries, or private conversation. Admins cannot edit, resume, or run another person's routine. One the workspace owns has [its own rules](#a-routine-the-workspace-owns).
- To anyone else, another person's routine doesn't exist.

## Interface and commands

- **The Routines page,** in the avatar menu, lists a person's routines, alerts included, with each one's state, schedule in words, last run and next run, and pauses, turns on, and removes them. One with a chat opens there. An alert or a routine with a task opens its own page, with its check or task, next run and run history. A new one starts from a component or the agent, not from this page.
- Admins get every routine under Workspace settings ([settings](settings.md#workspace)). `view.open` opens the Routines page. `/alerts` addresses in older messages lead to the same routine.
- Manage routines in chat, on that page, or through the CLI. Use a cron schedule or a one-time `runAt`, and a `check` for when to act.
- Inbox opens the routine's existing conversation. Answering a pending request there continues the run. A quiet completion clears its question and leaves unrelated reports alone. Waiting for a background job after approval keeps the run open without showing another question in Inbox.
- **In-chat controls:**
  - **Routine conversation header strip:** schedule in plain words and next run, an Active/Paused toggle, **Run now**, and a **Permissions** popover listing active routine grants with one-click revoke, and an **owner** popover that says whose it is, what it may see and do and whose sign-ins it reads with, and hands it to the workspace or back.
  - **Pending one-off follow-up bar:** shown in an existing conversation with an armed one-off (`Follow-up scheduled for Tomorrow, 9:00 AM · Cancel`), alongside the pattern of a [followed run](chat.md#a-followed-run).
- **History and removal:** long-lived routine conversations paginate older runs ("Show earlier runs"). Removing a routine (`routine.remove`) deletes its Postgres row, grants, and run history while leaving the conversation intact in chat history; removing a recurring routine's conversation from chat history automatically pauses the routine so it does not run invisibly.
- **Commands (`routine.*`):** `routine.list`, `routine.get`, `routine.create`, `routine.update`, `routine.pause`, `routine.resume`, `routine.remove`, `routine.run`, `routine.runs` (history plus keyword and date-range search over summaries), `routine.preview` (runs a check without saving or sending), `routine.from_dataset` (the check for what a component shows), `routine.grant.add`, `routine.grant.revoke`, `routine.transfer`, `routine.take`, and `routine.lend`. `routine.grant.add` gives the owner's recurring routine with a prompt the same target-scoped permission as *Allow always for this routine*, and no AI model is offered it. A one-off that names an existing conversation is refused where Dipper can't check the conversation, away from the running web server. Defined in `packages/core` over a Postgres `RoutineStore` and a `RoutineRunner` port wired to `@dipper/agent` in `packages/server/src`. The [external MCP](external-mcp.md#profiles) offers those an alert needs to everyone, for alerts only on the analyst profile.

## Deferred

- Slack delivery for routines.
