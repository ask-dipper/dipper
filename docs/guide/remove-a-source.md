---
title: Turn off or remove a source
for: developers
commands: [source.remove, source.pipe.remove, source.data.remove, source.key.remove, source.table.remove, source.table.data.remove, draft.discard, cube.remove, dbt.remove, run.wait, run.cancel]
---

# Turn off or remove a source

You’ve stopped using a tool, or connected one by mistake. There are three
levels of “remove,” and it helps to pick the lightest one that does the job:

1. **Turn it off.** New data stops arriving. Everything already loaded stays,
   and reports keep working on it.
2. **Delete its data.** The rows it loaded are removed from your warehouse.
   **This can’t be undone.**
3. **Remove everything built on it.** The tables, metrics and key go too.

**Who can do this:** Developers turn off sources and confirm each removal. Before deleting anything,
ask the people who use the reports what they still need.

## Turn a source off

Open the connector in **Discover → Connectors** and choose **Turn off** (shown
once nothing reads that source), or ask in chat: “Turn off Shopify orders.” For
a connector you built, ask “Unpublish the Helpdesk connector.” Dipper lists what
will stop; read it, then confirm.

To stop just one table or [spreadsheet tab](google-sheets.md), name it and its
connection: “Stop loading the returns table from the warehouse connection.” The
other tables carry on.

## Delete the data it loaded

Turn the source off first. Then ask, for example, “Delete the data the Item
Master connection loaded.” Dipper names the source and what will be deleted.
Check it’s the right one before you confirm, then check that the
[run](runs-and-the-queue.md) finished.

For a single table, it’s the other way around: stop loading the table, keep the
connection on and ask Dipper to delete that table’s rows.

If you reconnect the tool later, it loads from the beginning again, as far back
as the tool still keeps data.

## Remove everything built on a source

Ask “Remove the Item Master connection completely.” Dipper proposes the steps
in a safe order and asks you about each one:

1. Discard drafts that depend on the source.
2. Remove the cubes that publish its numbers, if nobody needs them.
3. Remove the tables built from it, starting with those nothing else reads.
4. Turn off the source or unpublish the connector.
5. Delete the data it loaded.
6. Remove its key, if nothing else uses it.

## What each level removes

**Turning off** stops the source’s loads and its schedule, and removes its
connection settings from your workspace’s files. Unpublishing a connector you
built also removes that connector’s files and code. The loaded data and the key
stay where they are.

**Deleting the data** removes the source’s raw and cleaned tables, its record
of how far it had loaded and its freshness times. The list of past runs stays.

**Removing the key** means entering it again if you ever reconnect.

## Troubleshooting

- **Dipper says something still reads it.** It names the table, source or setup
  that depends on what you’re removing. Change or remove that first. This check
  protects reports from breaking silently, so don’t try to work around it.
- **A key won’t delete.** A source that’s still on is using it.
- **A run is in progress.** Wait for it to end. Cancel it only if you’ve looked
  at what it’s doing.
- **One step in a full removal failed.** The earlier steps have already
  happened and stay done. Check what’s left before you retry.
