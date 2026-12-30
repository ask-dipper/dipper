# Upgrade written context

This changes both Postgres and the client repo. Use the [client upgrade checklist](new-client.md#upgrade-an-existing-client) and the steps below. Don't let an old writer run against the new tables or files.

## Before changing anything

1. Rehearse on a disposable workspace. Stop writes, scheduled work and the web server. Take a matching snapshot of the database, data directory and client repo, including its Git history. Record the current release. Prove you can restore those copies together and start the previous release before doing this on a client.
2. Inventory scripts, skills, routines and outstanding requests. Record counts and a few **permitted** reads for comparison, including a restricted event, a note and its correction. Have each owner check their own private items. Keep content out of the upgrade report.
3. Run the new release's local CLI as a developer, on the stack's machine, with the database available and the web server still stopped. In the commands below, replace the folder and operator. Use the same client folder throughout.

```sh
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com stack.migrate '{"checkContext":true}'
```

This is a read-only check. Expect equal `from` and `to` and a `context` result. `checked` counts stored rows, including drafts, revisions and the current preference as well as its history. Issue counts identify the kind and problem without returning people's words. `title_derived` calls for review: an old note uses its first line for display, and an old event title may need shortening. Stop on an incomplete schema, an unexplained count or any problem you haven't reviewed below. This check cannot tell you which scripts refer to a document or whether every reader can still open it.

Run the check from the **new** checkout against the old database. The update moves the company description into one workspace note, then drops the old table. For a description or definition marked `missing_workspace`, run `subject.initialize` as an admin on the **old** release before updating, or restore the correct `workspaceId` in access.yaml. If the workspace never had an ID, the failed update prints a line to add and commit. Never invent a replacement for a lost ID. Stop on `other_workspace` and verify the database and repo belong together. A description over 20,000 characters moves whole; shorten it before the next edit. Also check a legacy `context.md` by hand if the database predates the brand table.

If the workspace has `terms.yml` or `terms/<id>.md`, use the original repo with full Git history. Each current definition becomes an ordinary workspace note with its title, aliases, topics, audience and available revisions. A plain folder has no Git authors or earlier versions. If the check reports `incomplete_history`, fetch the full history and check again. Review any older version the importer cannot read before proceeding: it will stay in Git but be skipped in notes. If Git itself can't read the history (`unreadable_history`), fix access to the repo before updating. An unreadable current file (`unreadable_terms`) blocks the import. The local check's `termProblem` names the first file to fix. Run the check again after each fix. A `too_long` definition moves whole but must be shortened to 20,000 characters on its next edit. Resolve any disagreement between the two formats and rerun the check. Removed entries stay removed. File comments stay in Git.

## Convert and check

Keep writers stopped. Run the migration once, then the preview. The new commands other than `stack.migrate` need current tables.

```sh
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com stack.migrate
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com context.upgrade.preview
```

- Fix any `problems` and preview again. Check every file and every title marked as derived. Review `references.found` and read `references.manual`. The report flags possible uses in readable shared skills and workspace routines you manage. It doesn't edit them, check every caller or bypass access.
- Update the callers below. Review apps, saved functions, scripts outside Dipper, files with errors and pending approvals separately. Have people check personal routines and skills. Decline obsolete requests and ask for a fresh preview. Revise an untitled draft with a title before publishing it.
- Run the preview again after any edit. Use its `revision` below. The write checks the files again under the repo lock. It makes one commit adding `type: instruction` and a title to automatic skills. A conflict needs a new preview. If interrupted, inspect the working tree and preview again; don't discard edits.

```sh
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com context.upgrade '{"revision":"paste the preview revision here"}'
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com context.upgrade.preview
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com stack.migrate '{"checkContext":true}'
DIPPER_CLIENT_DIR=/path/to/client pnpm dipper --local --as developer@example.com workspace.validate
```

Expect no conversions left. Verify the imported notes with `context.search`, `context.get` and `context.history`, including a reader outside each restricted group. These notes have new IDs. The migration leaves the old files in place and never imports them again. Once verified, remove the obsolete files from the working tree in a separate commit. Compare counts, IDs, history, chart dates, correction links and access against the earlier checks. Except for the company description, old database revisions stay in their original format until read. Verify the newest description appears in `context.always` and only admins can open the migrated earlier versions. Older releases cannot read the new headers or recover the dropped table. If anything disagrees, keep writes stopped. Restore the matched snapshot and previous release **only before new writes**. After people have used the new release, repair forward so no work is lost or forgotten content restored.

## Update scripts, routines and skills

- Replace `recall` or an old `context.assemble` reference with `context.search`. Instead of sending the question, try `{"grep":["-inE","spring drop|launch"]}`, a topic, or a subject such as `{"subject":{"kind":"app","name":"weekly-sales"}}`. For events on a day, set both `from` and `to` to that day and `type` to `event`. Check `unavailable` and follow `next` as `after` with the same filters. The note and event hints in `discover` are gone.
- On the CLI, try `dipper context.search -inE -C2 'spring drop|launch'`. Put Dipper flags such as `--json` first. Each entry is a file. Use `-iF` for literal names, `-e` for several patterns, `-l` for matching IDs and `-c` for counts (including zero). Dipper selects the files. The server needs `/usr/bin/grep` and on Linux `/usr/bin/prlimit` from util-linux.
- Pass the returned `id` and `revision` to `context.get` before using a result. Use `context.history` for one entry's versions. Only notes support `knownAt`. Replace `brand.get`, `brand.history`, `brand.publish` and the `brand:brief` ID. Find the new note in `context.always`, then use `context.get`, `context.history` and the normal note commands. An admin can revise the published note even if its original author has left.
- Supply a short, nonblank, single-line `title` to `note.create`, `note.revise`, `memory.learn` and `memory.edit`. Send the whole title and body even when only one changed. `note.revise` keeps omitted topics and aliases; use `[]` to clear them. Preference and event writes replace omitted labels. Send an event's optional `text` again too.
- Move personal note drafting and publication out of shared chats and external MCP. Use a private Dipper chat, **What Dipper knows** or the CLI for `note.create`, `note.revise` and `note.publish`. External clients can still search and read published notes.
- Replace `term.*`, `term:<id>` and reads of `discover.terms`. A metric's definition governs its calculation. If no metric fits, search notes by title and aliases using `context.search`, then open the exact revision. Use the returned note ID and normal note commands for changes. Review references in routines, approvals and scripts: publishing a metric no longer retires a definition. Only the author can revise an ordinary note. Readers can publish corrections.
- An automatic skill needs a title and `type: instruction` alongside its existing name, description, activation, scope and summary. Explicit skills keep their format.
- Refresh clients that validate entire command replies. In particular, Inbox can contain a suggestion, and `schedule.status` lists a `suggestions` pass. Check the new schemas with the [CLI](guide/terminal.md).
