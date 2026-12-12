---
title: Shape tables
for: developers
commands: [source.declared, source.declare, dbt.draft, dbt.get, dbt.edit, draft.check, draft.check.get, dbt.snapshot.draft, dbt.snapshot.get, dbt.snapshot.edit, dbt.snapshot.remove, dbt.seed.draft, dbt.seed.edit, dbt.seed.remove, draft.preview, draft.publish, dbt.remove, dbt.cleanup, dbt.cleanup.list, mart.list, mart.get, mart.sql, run.wait, run.logs, warehouse.query]
---

# Shape tables

Raw rows are shaped into clean tables with dbt, a tool that builds tables from SQL.

## What you get

A table with one row for each thing you count, such as each order or each ticket, with every
column described.

## Who can do it

Developers.

## Steps

1. **Clean a raw table first.** Tools from the library come already cleaned. A connector you
   built, a Google Sheets tab, or a BigQuery table does not. For a Sheets tab or a BigQuery table,
   `source.declared` checks what is already declared and `source.declare` tells dbt about new or changed tables. Then, for each raw table, draft, check, and publish a small "staging" model that reads it and
   tidies its names and types. Name it `stg_<source>__<table>` and put it in the folder
   `staging/<source>`. Only a staging model may read a raw table. The final table in step 2 reads
   the staging model, never the raw table.
2. **Draft the table.** `dbt.draft` saves its SQL and a description of every column. It also needs
   to know:
   - who owns the table, unless your project names an owner for all tables,
   - which columns name one row (the key), or why there are none,
   - what each id identifies,
   - for each date and time, how it tells time,
   - for each amount, its currency,
   - for each column, whether it holds personal data.

   Dipper asks for these. It never guesses them, because a wrong one would pass the check and
   misdescribe your data. Before it saves the draft, Dipper has Pipelines read it against its
   rules, which takes seconds and doesn't wait for loads.

   To change a table you already have, or a draft that is still open, `dbt.get` reads its SQL and
   description as they are saved, and `dbt.edit` changes only the lines you name and keeps the
   rest, comments included. The change is a draft too, checked and published by the steps below.
3. **Check it.** `draft.check`, with the kind `dbt`, builds the draft in a test area. `run.wait`
   waits, and `draft.check.get` says whether it built, whether its tests passed, and how many rows
   it has.
4. **Preview and publish.** `draft.preview` shows what would change and what already reads the
   table. In chat, Dipper summarizes what one row represents, its key, and compact grouped
   bullets anchored to one real non-sensitive row from this draft's check, without sampling
   personal data or private text. `draft.publish` saves the table and starts a build.
5. **Keep a table's history, if you want one.** A snapshot keeps each version of a record, such as
   each product's category and price as they change. Name the table it watches, the column that
   names one record, and the columns to watch. `dbt.snapshot.draft` saves it, taking each
   column's description from the table it watches. `draft.check` and `draft.check.get` build and
   test it, and `draft.preview` and `draft.publish` show and publish it, each with the kind
   `dbt.snapshot`. Its history starts at the first build after you
   publish it. A change is dated when a build sees it, not when someone made it.
   For an existing SQL snapshot, read its file with `dbt.snapshot.get`. If its file holds only that snapshot and starts with a check strategy and a literal list of columns, use `dbt.snapshot.edit` to replace the list. Check, preview and publish the draft as above. The key and query stay the same.
6. **Keep a small table you were handed, if you have one.** A seed is a small table you paste
   into the chat as CSV, header row first, such as a list of regions and their targets. Dipper
   proposes each column's type, description, and whether it holds personal data, from the header
   and the first rows, and you confirm them. `dbt.seed.draft` saves it, `draft.check` and
   `draft.check.get` load and test it, and `draft.preview` and `draft.publish` show and publish
   it, each with the kind `dbt.seed`. Your tables then read it like any other. A seed keeps the data
   as you gave it. For a larger table, attach the `.csv` file to your message instead of pasting
   it. Dipper keeps the file and shows the AI model only its header and first rows. To correct a row or add a new one later, tell chat the seed, the identifying columns, and the new values. For example, “In region_targets, change July’s Northeast target to 85,000.” `dbt.seed.edit` saves a draft without a new upload. If several rows match, give another identifying value. Check, preview, and publish as before. Data maintained in a spreadsheet belongs in a Google Sheets load instead ([connect a tool](connect-a-tool.md)).

## What changes and where

- Drafts and checks touch nothing anyone reads.
- Discarding a draft, or publishing it, deletes the copy Dipper saved for its checks, and the test
  area its checks built. A check of the draft that is still running stops first.
- Publishing saves the table's SQL and description under `transform/` in your brand's repo, under
  your name, and rebuilds the tables in your warehouse.
- Removing a table with `dbt.remove` deletes it from your warehouse too, once the change is saved.
- Removing a snapshot with `dbt.snapshot.remove` deletes its history, which exists nowhere else.
  Dipper asks you first, and says when the history starts and how many rows it holds.
- Publishing a seed saves its CSV and its description under `transform/seeds/`. Changing it
  replaces the whole table, and the preview counts the rows added, removed, and changed, and names
  any column whose type or personal-data decision changed.
- Removing a seed with `dbt.seed.remove` deletes its table from your warehouse too.
- Removing a tool completely ([connect a tool](connect-a-tool.md)) removes the tables that read
  it first, with `dbt.remove`, starting with the tables nothing else reads.

## If it goes wrong

- **The draft is refused for a "forbidden dependency".** A final table reads a raw table directly.
  Add the staging model from step 1 and read that instead.
- **The draft comes back with a list.** Pipelines' rules named everything the draft breaks at
  once, such as something from step 2 that is missing, or an error that stops dbt reading it. The
  draft is saved as it is, and Dipper fixes the list and drafts it again before checking.
- **The check fails.** `draft.check.get` says where it stopped and lists every problem at once, in
  dbt's and the check's own words, with the model, column, or file each is about. When a test
  fails, a developer can ask Dipper which rows fail it, such as the products listed twice.
  `warehouse.query` reads them from the test area.
- **Someone fixed the table by hand.** An old draft of it may still be saved. Discard it, or
  publishing it would undo the fix.
- **A table can't be removed.** Something still reads it. `dbt.remove` names what.
- **The dbt model is gone but its warehouse table remains.** Open **Data → Models → Clean up
  removed model** and pick it from the list. The button appears only when `dbt.cleanup.list`
  finds a removed model with a table or view left over. You can also ask Dipper to run
  `dbt.cleanup`. Confirm the deletion. Dipper checks the repo's history and refuses while a
  model or cube still reads it. If Dagster doesn't have `dbt_model_drop`, have the operator update Pipelines first. Check
  the cleanup run in Data health or with `run.wait` before treating the table as deleted.
- **A snapshot's draft is refused for changing its key.** A published snapshot keeps its key, the
  way it compares, and the table it watches, so its history means one thing. Make a new snapshot
  under another name instead.
- **A seed's draft is refused.** Its header must match the columns, in order, as plain names such
  as `region_code`, and every row needs one value for each column. Pasted CSV is capped at 20,000
  characters, because it passes through the AI model. An attached `.csv` file can be up to 2 MB,
  in UTF-8, with a header row and at least one row after it.
