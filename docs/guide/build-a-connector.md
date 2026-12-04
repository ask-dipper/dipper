---
title: Build a connector
for: developers
commands: [source.pipe.draft, source.pipe.test, source.key.form, draft.check, draft.check.get, draft.publish, source.pipe.get, source.pipe.diagnose, source.pipe.remove, source.data.remove, run.wait, run.cancel, dbt.remove]
---

# Build a connector

For a tool the library doesn't cover. Dipper writes the connector with you from the tool's API
docs.

## What you get

A connector of your own, saved in your brand's repo, that loads the tool's data like any other.

## Who can do it

Developers.

## Steps

1. **Draft it.** Tell Dipper which tool. It reads the tool's API docs and writes the connector as
   settings: where the API is, how it signs in, and which lists to fetch. `source.pipe.draft` saves
   the draft. Nothing loads yet.
2. **Only if settings aren't enough,** Dipper writes a small piece of Python for one list, and
   tries it offline first with `source.pipe.test`.
3. **Enter the key** in the form `source.key.form` shows, as for any tool.
4. **Run a test load.** `draft.check`, with the kind `source.pipe`, loads a small sample, at most
   1,000 rows from each list, into a test area that nothing else reads. `run.wait` waits for it,
   and `draft.check.get` shows each table, its columns, and a few sample rows.
5. **Decide what is personal data.** For every table, say which columns hold a name, an email, an
   address, or the like. Dipper asks. It never decides for you.
6. **Publish.** `draft.publish` saves the connector and switches on its load, with a daily
   schedule that starts off.

Then [load the data](load-data.md).

**To unpublish a connector,** ask Dipper in the chat, such as "unpublish the Helpdesk connector".
Dipper asks you first, then takes it out with `source.pipe.remove`. To remove it with everything
made on it, follow the steps in [Connect a tool](connect-a-tool.md): this is the step that turns
it off. Then `source.data.remove` deletes the data it loaded, by the connector's name.

## What changes and where

- The draft and the test load touch nothing anyone reads.
- Discarding the draft, or publishing it, deletes the copy Dipper saved for its test loads, and the
  test area its test loads wrote. A test load of the draft that is still running stops first.
- Publishing adds `pipes/<name>.yaml` to your brand's repo, lists the connector in `client.yaml`,
  and writes a file that tells the table-building step about the raw tables and their personal data.
- Unpublishing deletes those files and the connector's Python, and takes it out of `client.yaml`,
  in one change. Its loads and schedule stop. The data it already loaded stays in the warehouse
  until `source.data.remove`, and its key stays saved.

## If it goes wrong

- **The test load is queued.** It waits its turn behind other runs. See
  [Runs and the queue](runs-and-the-queue.md).
- **Sample rows show "(masked)".** Only people with the `pii` scope see sample values before the
  personal-data decision is made.
- **Publish says to check first.** The test load must have passed for the exact version of the
  draft you are publishing. Run it again after any change.
- **The key needs replacing after publishing.** This may not work from the form yet. Ask whoever
  hosts your Dipper.
- **Its load starts failing after it was published.** `source.pipe.get` shows the connector as it
  was published, and `source.pipe.diagnose` tries it again into the test area. See
  [When something goes wrong](when-something-goes-wrong.md).
- **Dipper won't unpublish a connector.** Something still needs it, and Dipper names what:
  - One of your brand's tables reads its raw tables. `dbt.remove` takes that table out first,
    after anything that reads it.
  - A load of it is waiting or running. `run.cancel` stops it, or wait for it to end.
- **Freshness never shows for this data.** A connector you built doesn't report how up to date it
  is yet. See [Freshness](freshness.md).
