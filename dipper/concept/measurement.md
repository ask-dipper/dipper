# Logs and measurement

How I find out what went wrong, how Dipper is used, and what admins can check. Cost per client is in the usage ledger ([models and usage](models-and-usage.md#measuring-use)), and answer quality is in feedback ([chat](chat.md#feedback)) and [evals](evals.md).

## Errors, logs, and traces

The app server writes all three to the container's output through one structured log, so `docker compose logs` answers "why did the Monday report post nothing?" Nothing leaves the stack. A backend that keeps them elsewhere can be added later as one more destination for the same log, without changing what is logged.

- **Errors** are logged by their class, such as `TypeError`, never their message, which may quote a person's data. A failure the caller caused, such as a request the MCP endpoint refuses, is a warning; a failure of Dipper's own is an error.
- **Logs** are structured, and each line carries the ID of its request, which the reply returns too. A log names a field, never its value, as connectors and the data stack already require ([connectors](connectors.md), [data stack](data-stack.md)).
- **Traces** of an agent run are steps: each AI model call and command, with its name, AI model, tokens, cost, duration, and error. The agent hands them to a tracer the host gives it; with no backend added, none is given and they go nowhere.
- **Steps, never words.** Traces and logs hold no prompts, pasted images, answers, command arguments, or query results. Dipper never attaches them, so a backend added later never holds a conversation (below).
- **No session replay,** in any tool. Dashboards show customer names and orders, so a replay would capture customer data.

### Uptime and missed schedules

- Each stack answers `/healthz` at its web app and `/mcp/healthz` at its MCP address, to anyone and with nothing but that it is up, so any uptime checker can call them. Its web app also answers `/version` to anyone, with the Dipper release it runs, so whoever looks after a client can tell when it is behind.
- `schedule.status` says when each [pass](hosting.md#work-that-starts-by-itself) last ran and failed, and whether it is late, from any surface.
- The alert and routine schedulers each log a line every ten minutes that they are running, with the client's name, so one that stops shows as that line going missing ([alerts](alerts.md#schedule), [routines](routines.md#schedule-and-guardrails)).

## Usage events

Each stack records how Dipper is used in its own Postgres, next to the usage ledger. Nothing records clicks or screens.

- **One row per command call:** the command, the person, the surface (web, CLI, chat, MCP, a code run in the sandbox, or the schedule), the app or hub it touched, how long it took, and whether it worked. Commands are the only way to act in Dipper ([commands](commands.md)), so this covers every surface without a separate list of events. The queries that draw an app's components count once, as the app being opened.
- **Dipper's own work is its own.** A [scheduled pass](hosting.md#work-that-starts-by-itself) that did something adds one row, as `schedule.run` on the `schedule` surface with `dipper` as the person. One that found nothing due adds none, and neither do the checks and reads inside it or the polls that follow a run, so nobody seems to have used Dipper while they were away.
- **Never content:** no command arguments, results, or question text.
- **90 days with names.** A nightly job then rolls older rows into daily totals by command, surface, and app, with the count of distinct people but no names. The totals are kept for the contract term. `usage.totals` shows them to developers and admins.

## Reading conversations

I see no conversation's words by default. Agent traces show me what each run did, without the words.

- **Feedback.** A thumbs up or down sends that conversation to my review list. The feedback box says so before it's sent. The list lives in the stack's Postgres, and I read it on the stack with a CLI-only command, `dipper feedback-review`.
