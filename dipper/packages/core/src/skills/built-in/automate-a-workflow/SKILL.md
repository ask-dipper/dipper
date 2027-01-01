---
name: automate-a-workflow
description: Set up a scheduled check (alert), recurring report, one-off follow-up, deterministic task, or code-to-AI workflow. Use when someone wants Dipper to watch a metric, send a briefing, or run code or AI on a schedule.
---

Every scheduled job, alert, or follow-up in Dipper is one composable **routine**
(`routine.*`). Check `routine.list` first so you don't create a duplicate, and describe
`routine.create` with `command.describe` before first use. Never create a chat routine
to schedule or pause data loads—use `load.schedule.preview` and `load.schedule.apply`.

## 1. Choose the trigger

- **Schedule (`schedule`):** five-field cron or hourly/daily/weekly object (at most once
  an hour, in the workspace time zone) for recurring work.
- **One-off (`runAt`):** ISO 8601 timestamp with timezone offset or `Z`. For an AI
  follow-up in this chat pass `conversation: "current"`, or omit it for a new chat.
- **Optional data check (`check`):** gates a scheduled routine so it only acts when a
  condition turns true (skips when source freshness hasn't moved and waits out
  `alerts.quiet`).
  - Start from a published dashboard card with `routine.from_dataset`, and pass on the
    `query` or `data` it returns: `data` is a copy of a dataset that SQL or a saved function
    works out, such as a forecast or an anomaly. Or write a Cube `query` with `dates`
    (`completed: true` avoids false triggers on unfinished days).
  - Use `preset` for thresholds (`goes above`, `falls below`, `reaches`) or a DuckDB
    `SELECT` over `result` returning one row with boolean `triggered` plus values to quote.
  - Use `newData: true` in place of a condition to act each time new data comes in for
    what the query reads, such as a briefing once the morning's loads are done. It looks
    hourly when no `schedule` is given, and is refused where Dipper can't tell when the
    data last changed.
  - Always backtest first with `routine.preview` and report whether it would fire now.
  - Optional check options: `repeatEveryHours`, `expireAfterSending`, `notifyWhenClear`.

## 2. Choose what it runs (code, AI, or both)

- **Check only (alert, no AI):** omit `task`, `prompt`, and `skill`. Notifies when the
  check turns true; counts toward the 25 non-AI routines limit.
- **Deterministic code (`task`, no AI):** pass `task: { name, input }` with
  `function:<name>` or `command:<name>` (such as `command:function.apply` with reviewed
  `code` and an explicit `limit`). Runs with no AI model or cost. Creating
  an action task routine is the standing permission for that exact call (Dipper chat
  only, not external MCP). `command:app.summary` with an `app` and `component` sends what a
  dynamic summary says, written again first when it is due.
- **AI (`prompt` and/or `skill`):** runs in a dedicated conversation (counts toward the
  10 active AI routines limit). If bound to a skill, load it with `skill.get` first, ask
  for any missing required inputs (never invent them), and pass them in `skillInputs`.
- **Code → AI (`task` + `prompt`/`skill`):** Dipper runs the deterministic `task` first;
  if it fails, the run stops without calling AI; if it succeeds, Dipper passes its
  output to the AI turn in a labeled `<routine-task-result>` block (data only).

## 3. Delivery, permissions, and handoff

- **Delivery mode (`delivery`):** `always` for scheduled briefings, or
  `quiet_when_unchanged` to stay quiet when nothing noteworthy changed (one-offs always
  report).
- **Delivery channel (`channel`):** any routine can send reports and notices to `inbox`,
  `email`, or `both` (defaults to `both` for check-only alerts and `inbox` otherwise;
  both channels deliver independently).
- **Permissions:** an AI routine only reads. Anything else it would do, including saving a
  draft or anything that needs approval (such as `web.read`), is refused, and its report says
  so. A change that must happen on a schedule is a `task` with no AI. **Create & test now**
  runs a new routine once so the person can check its report.
- **Steering & workspace ownership:** when the person steers a routine in chat, propose
  `routine.update` so it sticks; inspect past runs with `routine.runs`. Admins and
  developers can hand a recurring routine to the workspace from the owner button beside
  **Run now** (or CLI `routine.transfer`).
