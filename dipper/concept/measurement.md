# Logs and measurement

How I find out what went wrong, how Dipper is used, and what admins can check. Cost per client is in the usage ledger ([models and usage](models-and-usage.md#measuring-use)), and answer quality is in feedback ([chat](chat.md#feedback)) and [evals](evals.md).

## Errors, logs, and traces

The app server writes all three to the container's output through one structured log, so `docker compose logs` answers "why did the Monday report post nothing?" Nothing leaves the stack. A backend that keeps them elsewhere can be added later as one more destination for the same log, without changing what is logged.

- **Errors** are logged by their class, such as `TypeError`, never their message, which may quote a person's data. The line also has the release and the lines of Dipper's own source the error came from, such as `packages/core/src/registry.ts:710`, and nothing else of its stack. A command that broke adds its name and a reference. In chat and over MCP, the reply gives everyone the reference, so a person who quotes it can be matched to the line, and gives a [support account](access.md#roles) the source lines too. A failure the caller caused, such as a request the MCP endpoint refuses, is a warning; a failure of Dipper's own is an error.
- **Logs** are structured, and each line carries the ID of its request, which the reply returns too. A log names a field, never its value, as connectors and the data stack already require ([connectors](connectors.md), [data stack](data-stack.md)).
- **Traces** of an agent run are steps: each AI model call and command, with its name, AI model, tokens, cost, duration, and error. The agent hands them to a tracer the host gives it; with no backend added, none is given and they go nowhere.
- **Steps, never words.** Traces and logs hold no prompts, pasted images, answers, command arguments, or query results. Dipper never attaches them, so a backend added later never holds a conversation (below).
- **No session replay,** in any tool. Dashboards show customer names and orders, so a replay would capture customer data.

### Uptime and missed schedules

- Each stack answers `/healthz` at its web app and `/mcp/healthz` at its MCP address, to anyone and with nothing but that it is up, so any uptime checker can call them. Its web app also answers `/version` to anyone, with the Dipper release it runs, so whoever looks after a client can tell when it is behind.
- `schedule.status` says when each [pass](hosting.md#work-that-starts-by-itself) last ran and failed, and whether it is late, from any surface.
- The schedulers for checks and for routines each log a line every ten minutes that they are running, with the client's name, so one that stops shows as that line going missing ([alerts](alerts.md#schedule), [routines](routines.md#schedule-and-guardrails)).

## Usage events

Each stack records command calls in its own Postgres, next to the usage ledger. Nothing records clicks or screens. An ordinary read does not start a piece of [work](work.md).

- **One call, one row.** Each recorded call has a start time, duration, command, surface, account, and success or failure. The row also names the app or hub a call that worked touched. No prompts, arguments, SQL, results, exported contents or error messages, and nothing of what set the call off.
- **90 days with names.** The nightly job totals finished UTC days by command, surface and app. `usage.totals` gives developers and admins the calls, failures and number of people in each row. Don't add the number of people across rows: one person can be in several. Totals keep no names and last for the contract term.
- **Recently opened apps** come from these rows, by the app's name, and show only what the person can open today. Someone given a former colleague's address starts with none.

### What usage can miss

The log writes in the background. A failed write, a full queue or a crash can lose a row without stopping the command. A workspace without a database keeps at most the current process's events. Absence from usage proves nothing.

An app opening counts once, not for every query that draws its components. Headless renders, repeated chat reads and routine status polls from the page don't count. Some deliberate reads look just like page draws or polls, including dataset calls from external MCP, so they too can be absent. A [scheduled pass](hosting.md#work-that-starts-by-itself) that acted adds a `schedule.run` row for `dipper`; an idle pass adds none. Commands a routine runs have rows of their own, under its owner and the surface `schedule`.

## The action log

One log says who did what. A command in it has a line as it starts and a line as it ends: `done`, `failed`, `stopped` or `unknown`. [Work](work.md) and the [changes functions make in other tools](connections.md#the-record) are lines of the same log. The database refuses to change or delete a line. It only lets words be cleared ([retention](privacy-and-retention.md#retention)).

Before Dipper starts a shared change, an approval, an access change, an external action or an explicit export, it must be able to record the action durably. A decision about work is saved in the same step as the work it lets go ahead. The exceptions are ending a credential, declining one, and taking away someone's access in `access.yaml`, which [go ahead without a record](#access-grants). Ordinary reads and private drafting don't depend on this log. Changing the shared draft of a published app, changing a shared model draft, starting a live connector check and publishing all require it. Authors can save and discard their own private app, function and component drafts without an audit record. Anyone who changes or discards someone else's draft needs one. In chat, a decision about a write or a new web host is audited. An answer to an ordinary question, such as which month to use, stays out of the audit.

- Dipper reserves an operation once, then records its outcome. A retry carrying the same trusted operation key cannot start that effect again. A fresh direct invocation is a new operation, even with the same arguments. Dipper never infers a retry from matching text. A new explicit approval can authorize a new attempt.
- A scheduled check uses its work record, including when it tells the owner it paused. If Dipper stops after sending a message but before saving the outcome, a retry may send the message twice.
- A line that started and never ended, or ended as `unknown`, means the action **may have happened**. Check before acting again. A failed command doesn't promise that an outside service rolled back. A streamed dataset export stays open until delivery finishes or stops.
- Before the browser makes a CSV from a saved answer, a custom card or a custom app, `export.browser` checks access and records the download. The server takes the person from the caller, never the report. Only a web session marks that identity as verified; a local picker records the selected person as unverified. For an answer the server checks that the person is in the chat, and the saved call. The conversation ID and call ID identify that snapshot. For a card or a custom app it checks that the person can open it, and records which of the two it was and whether it was a draft. App names and card IDs could reveal restricted work, so they stay out of this record and of usage.
- The browser reports the row count and, for a custom card, the displayed code revision. Dipper doesn't send the file, filters or cell values back to record it. Success means Dipper allowed the download, not that the file reached disk. A modified client can misreport it or skip the check and save data already on the page.
- The log is kept in the stack's database and nowhere else. A workspace without a database can read, and draft privately, but can't publish, export or make any other guarded change. The same holds while the database is out. `stack.migrate` can create the tables before they exist.
- `usage.audit` lets admins and developers inspect named actions across the workspace. It gives the operation ID, command, account, surface, times, outcome, the approval that let it go ahead when a person gave one, the work a decision was about, and the export and [access](#access-grants) details. Older actions have no `metadata`. If the details are damaged or from an unknown version, `metadata` says `unreadable` for that action alone. It gives no other arguments, results or private reading history, and grants no access to the subject. Opening an object never shows who read it. The log lasts for the [contract term](privacy-and-retention.md#retention), independently of usage. Chat and other AI models can't read it. They can read what Dipper changed in other tools, with `outside: true`.

### Access grants

The action log records these ways of giving someone access, or ending it:

| What happens | Recorded as |
| --- | --- |
| An API token is made or revoked | `token.create`, `token.revoke` |
| A person allows or declines an app, or disconnects it | `connected_app.approve`, `connected_app.deny`, `connected_app.revoke` |
| An app gives up its own access | `connected_app.withdraw` |
| A person allows or declines `dipper login`, or the CLI logs out | `cli_sign_in.approve`, `cli_sign_in.deny`, `cli_sign_in.end` |
| Someone ends a browser's or a CLI's sign-in | `session.revoke` |
| People, roles, groups or scopes change | `access.edit` |

- **Giving access needs a record first.** Dipper reserves the record before it approves anything. If it can't, or the log doesn't answer in 5 seconds, nothing is allowed and nothing works as a credential. If the approval then fails, or its outcome can't be recorded, the record stays unfinished and the person is told to check and start again. It is never shown as a success. The database can still finish a write after Dipper stopped waiting. A late start adds an unfinished record, even for something that was refused. A late outcome completes the record correctly, though Dipper said it couldn't confirm it.
- **Taking access away waits briefly for the audit, then goes ahead.** Revoking, disconnecting, logging out and declining wait up to 2 seconds in all, before and after the change, and the server's log says `audit_write_failed` with the action's name and nothing about the person. The same holds for an `access.edit` that only takes access away. Dipper decides that by comparing what everyone holds before and after, while it holds the file, so a change that lands first can't turn a removal into a grant. Anything else, including an edit that mixes the two, needs the record. So does renaming or removing a whole group or scope, since it also rewrites apps and Cube policies.
- **One request takes one answer**, and only from someone who may give it. An app's request belongs to whoever is signed in, so two people who open the same link each answer for their own account. A second answer is refused and adds no record. After going back to a page already answered, start again from the app or with `dipper login`.
- **The details are a fixed list**: the kind of access, its scopes, the ID of its row, when it expires, and whose it was when someone else acted. For `access.edit` they are each change's people, groups, scopes, role and admin flag, which `access.list` shows to the same readers while they exist. The audit also keeps the emails, groups and scopes of people and things since removed, for as long as it keeps the record, as it already does for whoever acted. No token, code or secret is kept in any form, nor the names people give tokens, apps, computers or descriptions.
- **A CLI's approval and its later `session.revoke` can't be matched by ID**, only by person and time: the approval comes before the session exists. Adding a link later wouldn't cover earlier records.
- **Not recorded:** ordinary sign-ins, linking a Google account to sign in with, the short-lived pass a CLI on the server's own machine uses, tokens that refresh themselves, an app that reconnects under an approval it already has, and access that expires, which nothing happens to mark. Neither is Better Auth's automatic cancel when an old refresh token is used again, nor the clean-up after someone edits `access.yaml` by hand, which Git records. `access.edit` stands for the credentials it ends and the chats it deletes.

## Reading conversations

I see no conversation's words by default. Agent traces show me what each run did, without the words.

- **Feedback.** A thumbs up or down sends that conversation to my review list. The feedback box says so before it's sent. The list lives in the stack's Postgres, and I read it on the stack with a CLI-only command, `dipper feedback-review`.
