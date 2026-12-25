# Routines

A routine runs a person's prompt or [skill](skills.md) in a private chat, or [one task without AI](#a-routine-without-ai), once at a chosen time, on a schedule, when a message arrives or when an alert turns true. News, questions and failures reach [Inbox](inbox.md). An [alert](alerts.md) checks data with SQL.

## The routine

- **Two shapes:**
  - **Recurring routine:** runs on [incoming messages](inbox.md#messages-that-start-routines) from selected coworkers, when an [alert](#schedule-and-guardrails) turns true, or on a five-field cron schedule in the client's time zone (at most once an hour, sharing the cron format of [alerts](alerts.md#schedule)). Owns one dedicated routine conversation, shown once in `Recent` with a recurring mark.
  - **One-off routine:** runs once at a chosen time (`run_at`, in the client's time zone) and becomes **completed** after it runs. Targets either an **existing conversation** (carrying its full context, as a deferred follow-up) or a **new conversation**. Recurring routines never target an ordinary conversation.
- **Owner and storage:** a routine belongs to one person. Anyone signed in can create one, whatever their role, up to 10 active routines each. One without AI counts with their [alerts](alerts.md) instead, 25 in all. Routines live in the stack's Postgres (the `routine` table, with their runs kept as [work](work.md)), not the client repo, since viewers create them and they are personal, like alerts and conversations.
- **States:** **active**, **paused** (with a reason when Dipper pauses it), or **completed** (for one-offs that have run).
- **What it runs:** a prompt, a named [skill](skills.md) (with fixed answers to any required [skill inputs](skills.md#inputs) captured at creation, plus optional extra instructions), or both. Binding to a skill by name means updates to the skill apply automatically to later runs.
- **Names in its text:** renaming a metric changes its name in every routine's prompt, skill inputs and task, without showing them to the person renaming, and leaves its schedule and grants alone. A routine that names a metric stops it from being removed. An admin can learn that someone's routine names a metric, and still not read its prompt.
- **Delivery mode** (for recurring routines; one-offs always report):
  - **Always report:** posts the full reply and marks the conversation unread, for scheduled briefings such as a Monday sales report.
  - **Quiet when nothing new:** when nothing noteworthy changed, records a **quiet run**—a collapsed, expandable divider (`Dec 7 · 9:00 AM · Nothing new`) with no unread dot—for checks such as new Dipper releases or broken apps.

## A routine without AI

A routine can run a task in place of a prompt: one saved [function](functions.md), one [command](commands.md) or one [workflow](workflows.md), with fixed inputs. It has no chat, uses no AI model and costs nothing, so it also runs while chat is off or no AI model is set.

- **Making one:** `routine.create` takes a `task`, such as `{ name: "function:workspace.weekly_report", input: { params: { weeks: 6 } } }`, with any trigger. The task is checked when it is saved. A routine never changes from one with a task to one with a chat, or back.
- **Its result** goes to the owner's Inbox: a function's summary, values and warnings, and up to 10 rows of each table. `quiet_when_unchanged` says nothing while the result is the same as last time.
- **What it may run:** what its owner could run themselves, from where they made it, except what needs a chat or a signed-in browser, what changes routines, and what sends something outside Dipper.
- **A change needs permission.** A task that changes something holds the same [grants](#permissions-and-grants) as any routine. Until its owner permits exactly that change, the routine stays paused and says what it needs. They permit it under **Inbox settings** or with `routine.grant.add`, never through an AI model. A change that can't be granted is refused when the routine is made, as is any change in a one-off or a message-triggered routine, which hold no grants.
- **A change that is cut off** may or may not have happened. Dipper pauses the routine and asks its owner to check, and never repeats it by itself.
- **A workflow** gets the day it is for: an input written `"$due"` is the day the run was due, in the client's time zone, and `"$due-7d"` is seven days before, so a late run still covers its own week. A step that changes something [asks in Inbox](workflows.md#a-run) each time and needs no grant. While one waits, the next run still starts.
- **When it fails,** Inbox says why. The [limits](#schedule-and-guardrails) on failures are the same.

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

- **Message-triggered runs** treat the incoming text as untrusted data and link back to the original message. They require permission for every write, even after an earlier approval or a restart. Draft edits and tools of outside MCP servers ask too. Scripts run with read access only. A message sent by a routine never starts another routine.
- **Permission to send** is managed in [Inbox settings](inbox.md#permission-to-send), separately for each routine.
- **Target-scoped routine grants:** a person can grant standing permission **for one specific routine** to run an eligible gated command against a concrete target derived automatically from the approved call:
  - `web.read` is scoped to a host and path prefix, rejecting dynamic query parameters so untrusted data cannot be smuggled in a URL query string.
  - Write commands are scoped to their resource key (such as `app.publish` on one `app`, `draft.publish` on one `(kind, name)`, `load.start` on one `load`, or targetless idempotent commands such as `home.mirror.refresh`).
  - Grants never widen role, groups, or scopes: every call still executes through `runCommand` as the owner at run time, with live access checks and `unreadPublish` enforced.
- **How grants are taught:**
  - **Test-run-to-teach:** creating a recurring routine offers **"Create & test now"** (recommended default, opening the routine conversation and running it live right away) alongside **"Create without running now"**. The person proves the prompt works and grants concrete calls in context. One-off routines simply arm their timer.
  - **Pause-and-promote:** if an unattended run hits an unapproved eligible action, it pauses with the unread dot and shows a confirmation card with **Allow once**, **Allow always for this routine** (naming the derived target), and **Don't allow**. Answering resumes the run; *Allow always for this routine* saves the grant for later runs.
- **Never auto-allowable:** these always ask each time and never offer *Allow always for this routine*:
  - **Deletes, discards, archives, trims, cancels, and renames:** any `*.remove`, `*.discard`, `dbt.cleanup`, `load.history.trim.apply`, `source.table.empty.apply`, `load.history.cancel`, `run.cancel`, `app.set` setting `archived`, `app.restore_version` with `replace: true`, and `model.rename`.
  - **Access, visibility, lock, and ownership changes:** `access.edit`, `access.person.invite`, `draft.publish` with `kind: "cube.access"`, `kind: "cube.edit"`, `kind: "cube.review"`, or `kind: "cube.view.edit"`, `event.publish` and `skill.publish`, whose text carries the groups that see them, and `app.set` setting `visibility`, `groups`, `owner`, or `locked`.
  - **External and recurring outbound sends:** any command with `effects: "external"` (such as `feedback.file`), and `alert.create`, `alert.update`, and `alert.resume`. A tool of an outside [MCP server](mcp-servers.md#what-may-run) follows its own setting instead of a grant: on Always allow it runs unasked in an unattended run too, and on Ask first it opens a card and waits, each time.
  - **Routine self-modification:** any write `routine.*` command, preventing a routine from creating or editing routines or expanding its own grants.
- **Only listed commands:** `packages/core/src/routines/grants.ts` lists the commands a routine may hold permission for, each with the one thing a permission covers. One that isn't there can't be granted, so a new destructive command can never become auto-allowable by accident.
- **Sandbox code runs:** `code.run` stays read- and draft-only unattended; any `asks` a script lists still pause for confirmation.

## Schedule and guardrails

- **Schedule:** timed recurring routines reuse the five-field cron parser and lookback rules of [alerts](alerts.md#schedule): one minute number so a routine runs at most once an hour, read in the client's time zone, with 7-day downtime catch-up and the same clock-change handling. One-off routines fire once at or after `run_at` (within the 7-day lookback).
- **Minute pass:** the app server makes one [pass](hosting.md#work-that-starts-by-itself) each minute alongside alerts and logs a ten-minute liveness line ([logs and measurement](measurement.md#uptime-and-missed-schedules)).
- **One record:** each run is a piece of [work](work.md), named after the routine and the time it was due, so a restart or a second server can't start it twice. A run that was under way when Dipper stopped carries on, and Dipper looks at how it went when it is back.
- **Skip while busy or waiting:** if a timed recurring routine's conversation has an active turn, an open confirmation card, or an in-flight [followed run](chat.md#a-followed-run), a due trigger is skipped and recorded as `skipped` so runs never pile up.
- **Started by an alert.** A recurring routine with `alert` runs each time that alert of its owner's would tell them it is true, so the alert's own check and options decide when. It has no schedule. An alert that turned true more than once meanwhile starts it once. When the alert is removed, the routine is paused and says so.
- **Message queue.** A recurring routine with `senders` has no cron or next scheduled time. The minute pass reads pending messages in arrival order. A busy conversation or an outstanding question keeps the next message waiting.
- **No `ask` interruptions:** unattended runs take the likely reading and state their assumptions rather than calling `ask`, reserving pauses for unapproved actions and followed runs.
- **Spending limits:** before starting a run, Dipper checks the client's monthly AI limit, the host's when the run would use a host key, and the owner's ([AI models and usage](models-and-usage.md#caps)). At or over any, the run is skipped without calling the AI model, recorded as `skipped`, and adds a Dipper note to the conversation. Routine spend is recorded in the usage ledger under the owner like any chat run.
- **Failures and pause backoff:** after 3 failed runs in a row for an intraday routine, 2 in a row for a daily or slower one, or 7 days of consecutive failures or skipped-waiting runs, Dipper pauses the routine with a reason and posts a Dipper note in its conversation.
- **No alert quiet period:** routines do not inherit `alerts.quiet`, so early-morning briefings run when scheduled.

## Access

- Runs execute as the owner with their current role, groups, and masking.
- Leaving `access.yaml` pauses all of a person's routines automatically; nothing reassigns or deletes them.
- If a bound skill is removed, switched off, or no longer accessible to the owner, the run fails clearly and pauses the routine with the reason.
- **Admins** can list, pause, and remove any routine in the workspace, seeing its owner, name, schedule, state, last run, and AI spend—never its prompt, summaries, or private conversation (matching [alerts](alerts.md#access)). Admins cannot edit, resume, or run another person's routine.
- To anyone else, another person's routine doesn't exist.

## Interface and commands

- Manage routines in chat or through the CLI. Inbox settings also creates, pauses and resumes message-triggered routines and changes their senders. It lists routines without AI, which have no chat, to permit, run, pause and resume. `routine.create` and `routine.update` take a list of `senders`, or an `alert`, in place of `schedule`.
- Inbox opens the routine's existing conversation. Answering a pending request there continues the run. A quiet completion clears its question and leaves unrelated reports alone. Waiting for a background job after approval keeps the run open without showing another question in Inbox.
- **In-chat controls:**
  - **Routine conversation header strip:** schedule in plain words and next run, an Active/Paused toggle, **Run now**, and a **Permissions** popover listing active routine grants with one-click revoke.
  - **Pending one-off follow-up bar:** shown in an existing conversation with an armed one-off (`Follow-up scheduled for Tomorrow, 9:00 AM · Cancel`), alongside the pattern of a [followed run](chat.md#a-followed-run).
- **History and removal:** long-lived routine conversations paginate older runs ("Show earlier runs"). Removing a routine (`routine.remove`) deletes its Postgres row, grants, and run history while leaving the conversation intact in chat history; removing a recurring routine's conversation from chat history automatically pauses the routine so it does not run invisibly.
- **Commands (`routine.*`):** `routine.list`, `routine.get`, `routine.create`, `routine.update`, `routine.pause`, `routine.resume`, `routine.remove`, `routine.run`, `routine.runs` (history plus keyword and date-range search over summaries), `routine.grant.add`, and `routine.grant.revoke`. `routine.grant.add` gives the owner's recurring routine the same target-scoped permission as *Allow always for this routine*, and no AI model is offered it. A one-off that names an existing conversation is refused where Dipper can't check the conversation, away from the running web server. Defined in `packages/core` over a Postgres `RoutineStore` and a `RoutineRunner` port wired to `@dipper/agent` in `packages/server/src`, with no external MCP adapter in v1.

## Deferred

- A dedicated Routines management page, outbound delivery channels (email and Slack), shared or workspace-owned routines, and external MCP access.
