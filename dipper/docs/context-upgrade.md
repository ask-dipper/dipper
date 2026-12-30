# Upgrade written context

This changes both Postgres and the client repo. Use the [client upgrade checklist](new-client.md#upgrade-an-existing-client) and the steps below. Don't let an old writer run against the new tables or files.

## Before changing anything

1. Rehearse on a disposable workspace. Stop writes, scheduled work and the web server. Take a matching snapshot of the database, data directory and client repo, including its Git history. Record the current release. Prove you can restore those copies together and start the previous release before doing this on a client.
2. Inventory scripts, skills, routines and outstanding requests. Record counts and a few **permitted** reads for comparison, including a restricted event, a note and its correction. Have each owner check their own private items. Keep content out of the upgrade report.
3. Run the new release's local CLI as a developer, on the stack's machine, with the database available and the web server still stopped. In the commands below, replace the folder and operator. Use the same client folder throughout.

```sh
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com stack.migrate '{"checkContext":true}'
```

This is a read-only check. Expect equal `from` and `to` and a `context` result. `checked` counts stored rows, including drafts, revisions and the current preference as well as its history. Issue counts identify the kind and problem without returning people's words. `title_derived` calls for review: an old note uses its first line for display, and an old event title may need shortening. Stop on any other problem, an incomplete schema or an unexplained count. This check cannot tell you which scripts refer to a document or whether every reader can still open it.

## Convert and check

Keep writers stopped. Run the migration once, then the preview. The new commands other than `stack.migrate` need current tables.

```sh
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com stack.migrate
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com context.upgrade.preview
```

- Fix any `problems` and preview again. Check every file and every title marked as derived. Review `references.found` and read `references.manual`. The report flags possible uses in readable shared skills and workspace routines you manage. It doesn't edit them, check every caller or bypass access.
- Update the callers below. Review apps, saved functions, scripts outside Dipper, files with errors and pending approvals separately. Have people check personal routines and skills. Decline obsolete requests and ask for a fresh preview. Revise an untitled draft with a title before publishing it.
- Run the preview again after any edit. Use its `revision` below. The write checks the files again under the repo lock. It makes one commit converting `terms.yml` to `terms/<id>.md` and adding `type: instruction` and a title to automatic skills. A conflict needs a new preview. If interrupted, inspect the working tree and preview again; don't discard edits.

```sh
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com context.upgrade '{"revision":"paste the preview revision here"}'
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com context.upgrade.preview
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com stack.migrate '{"checkContext":true}'
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --as developer@example.com workspace.validate
```

Expect no conversions left. Compare counts, IDs, history, chart dates, correction links and access against the earlier checks. Old database revisions stay in their original format until read. Nothing republishes them. If anything disagrees, keep writes stopped. Restore the matched snapshot and previous release **only before new writes**. After people have used the new release, repair forward so no work is lost or forgotten content restored.

## Update scripts, routines and skills

- Replace `recall` or an old `context.assemble` reference with `context.search`. Instead of sending the question, try `{"grep":["-inE","spring drop|launch"]}`, a topic, or a subject such as `{"subject":{"kind":"app","name":"weekly-sales"}}`. For events on a day, set both `from` and `to` to that day and `type` to `event`. Check `unavailable` and follow `next` as `after` with the same filters. The note and event hints in `discover` are gone.
- On the CLI, try `dipper context.search -inE -C2 'spring drop|launch'`. Put Dipper flags such as `--json` first. Each entry is a file. Use `-iF` for literal names, `-e` for several patterns, `-l` for matching IDs and `-c` for counts (including zero). Dipper selects the files. The server needs `/usr/bin/grep` and on Linux `/usr/bin/prlimit` from util-linux.
- Pass the returned `id` and `revision` to `context.get` before using a result. Use `context.history` for one entry's versions. Only notes support `knownAt`. For the company description alone use `brand.get`, `brand.history` and `brand.publish`.
- Supply a short, nonblank, single-line `title` to `note.create`, `note.revise`, `brand.publish`, `memory.learn` and `memory.edit`. Send the whole title and body even when only one changed. `note.revise` and `brand.publish` keep omitted topics and aliases; use `[]` to clear them. Preference and event writes replace omitted labels. Send an event's optional `text` again too.
- Move personal note drafting and publication out of shared chats and external MCP. Use a private Dipper chat, **What Dipper knows** or the CLI for `note.create`, `note.revise` and `note.publish`. External clients can still search and read published notes.
- Use `term.publish` for a definition, still called `description` in the command. Keep the original ID. An automatic skill needs a title and `type: instruction` alongside its existing name, description, activation, scope and summary. Explicit skills keep their format.
- Refresh clients that validate entire command replies. In particular, Inbox can contain a suggestion, and `schedule.status` lists a `suggestions` pass. Check the new schemas with the [CLI](guide/terminal.md).
