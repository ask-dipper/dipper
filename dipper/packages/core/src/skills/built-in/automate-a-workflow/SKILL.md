---
name: automate-a-workflow
description: Set up a scheduled check (alert), recurring report, one-off follow-up, or no-AI scheduled task. Use when someone wants Dipper to watch a metric, send a briefing, or run a command on a schedule.
---

Every scheduled job or alert in Dipper is a **routine** (`routine.*`). Check
`routine.list` first so you don't create a duplicate. Never create a chat routine
to schedule or pause data loads—use `load.schedule.preview` and `load.schedule.apply`
instead.

## Choose the right shape

Pick the simplest shape that fits (describe `routine.create` with `command.describe`
before first use):

1. **Alert (check only, no AI):** watches a number and notifies the person when a
   condition turns true. Uses no AI model, costs nothing, and counts toward the 25
   non-AI routines limit.
   - Start from an existing dashboard card with `routine.from_dataset` (Cube datasets
     only; derived datasets need a custom check query), or build a Cube `query` with
     `dates` (use `completed: true` to avoid false triggers on unfinished days).
   - Use `preset` for simple thresholds (`goes above`, `falls below`, `reaches`), or
     a single DuckDB `SELECT` over `result` returning one row with a boolean `triggered`
     column plus the values to quote.
   - Always test the check first with `routine.preview` and tell the person whether
     it would fire right now and what values it returned.
   - Confirm schedule (five-field cron or hourly/daily/weekly object, at most once an
     hour in the workspace time zone), `channel` (`both`, `inbox`, or `email`), and
     optional behavior (`repeat` hours, `expire` after sending, or `clear` when it
     turns false). Note that checks wait out workspace quiet hours (`alerts.quiet`)
     and skip when source freshness hasn't moved.
2. **Prompt or skill routine (with AI):** runs a prompt, a named skill, or both on a
   schedule or once at `runAt` (ISO 8601 with timezone offset or `Z`). Counts toward
   the 10 active AI routines limit.
   - If backed by a skill, load it with `skill.get` first, ask for any missing
     required inputs (never invent them), and pass them in `skillInputs`.
   - Optionally attach a `check` so the AI only runs when the condition turns true
     ("when refunds pass 8%, find out why").
   - Choose `delivery`: `always` for scheduled briefings (such as a Monday recap), or
     `quiet_when_unchanged` for checks that stay quiet when nothing noteworthy changed.
   - For a one-off follow-up, pass `conversation: "current"` to continue this chat or
     omit it for a new conversation.
3. **Task routine (no AI):** passes `task` (`function:<name>` or `command:<name>`)
   with fixed inputs. Runs with no AI model and delivers the result to Inbox.
   - For scheduled write-backs to an outside tool, use `command:function.apply` with
     the reviewed `code` (without `seen`) and an explicit `limit`.
   - Creating a routine that takes an action is the standing permission for that exact
     call; write/action task routines can only be created in Dipper chat, not over MCP.

## Permissions, testing, and handoff

- Reads and draft edits run unattended with no extra grants. For recurring prompt
  routines that need a gated action (such as `app.publish` or `load.start`), Dipper
  offers **Create & test now** so the person can grant target-scoped standing
  permission (*Allow always for this routine*) in context, revocable with
  `routine.grant.revoke`. Destructive, access, and external commands always ask.
- When the person steers an existing routine in chat, propose updating its
  instructions with `routine.update` so the change sticks. Use `routine.runs` to
  inspect past run summaries.
- If an admin or developer wants a recurring routine to belong to the workspace so it
  keeps running if they leave, tell them they can hand it over from the owner button
  beside **Run now** at the top of the routine's chat (or via CLI `routine.transfer`).
