---
title: Shape tables for reporting
for: developers
commands: [source.declared, source.declare, dbt.draft, dbt.get, dbt.edit, draft.check, draft.check.get, draft.check.keep, dbt.check.list, dbt.check.refresh, draft.preview, draft.publish, draft.undo, draft.discard, dbt.remove, dbt.cleanup, dbt.cleanup.list, mart.list, mart.get, mart.sql, run.wait, run.logs, warehouse.query]
---

# Shape tables for reporting

Raw data arrives the way the tool stores it, which is rarely the way you
report. An order might be spread over several raw tables, with timestamps in
UTC and amounts in mixed currencies. Before you can count orders reliably, you
need a **reporting table**: one row for each thing you count, with the dates,
amounts and names already settled.

You describe the table in plain English and Dipper writes the SQL. Behind the
scenes it uses dbt, a widely used tool that builds tables from SQL. You don’t
need to know dbt, but you do need to know what a row should mean.

**Who can do this:** Developers draft, check and publish tables. The decisions belong to the people
who use the report, so ask them first: which date counts, which currency, what
to leave out.

## Draft, check and publish a table

1. Check what’s [already loaded](load-data.md). Connectors from Dipper’s library
   usually come with cleaned tables you can build on straight away. Data from
   a connector you built, a Google Sheets tab or a BigQuery table needs one
   extra step first. Ask Dipper to build a **staging model**, a table that only
   tidies the raw column names and types.
2. Describe the reporting table you want:

   > I need one row per order. Use the order ID as the key and the date
   > the customer placed the order, in New York time. Keep amounts in USD.

   To change an existing table, describe only what should change. Dipper writes
   plain SQL with safe dbt Jinja (`ref()`, `source()`, `this`, `config()` without
   SQL hooks, nested macros, and incremental blocks). You can keep simple
   templates too. Set a name to a number, a quoted identifier, a date expression,
   a checked macro result or an integer setting like `var('days', 7) | int`.
   Loop over a literal list or a range of up to 100 items. Lists can hold
   simple values, tuples of the same length or records with the same fields.
   Use `loop.index` or `loop.index0` for position and `upper`, `lower` or
   `trim` on a local value. Conditions can compare a record field, `target.name`
   or `target.type` to a string, or test `loop.first` or `loop.last`.
   Put loops and target conditions after the opening `select` or `with`.
   Keep names in `ref()` and `source()` literal so Dipper can follow them
   in every branch. Nested loops, SQL hooks, environment reads and calls to
   the warehouse adapter aren't supported. Put configurable lists in a
   [seed](seeds.md) instead.
3. Read the draft. This is where mistakes are cheapest to catch. Check:

   - what makes a row unique, such as the order ID
   - the time zone of each date and the currency of each amount
   - which columns hold personal data, such as an email address
   - who owns the table

4. Ask Dipper to check the draft. It builds the table in a separate test area
   and runs tests on it. Look at whether the tests passed and whether the row
   count is plausible. If you had about 40,000 orders last year, 400,000 rows
   means something is duplicated.
5. Preview the change. Dipper lists the reports and tables that depend on this
   one, so you can see what else will move. Compare the sample rows with what
   you expect, then publish and wait for the [build](runs-and-the-queue.md).
6. [Make the table chartable](make-it-chartable.md). Until you do, nobody can
   ask about it.

Two related jobs have their own guides. To keep earlier versions of a record,
such as a product’s old prices, [track changes to a row](snapshots.md). To add
a small table you already have as a file, [upload a CSV](seeds.md).

## Check several edits together

Ask Dipper to check the open drafts of your tables together. For example,
“Check the orders and receipts drafts together. Show me the changes before
publishing.” Dipper can group them even when neither reads the other. The
group shares one check, preview and publication. If someone edits a member,
review the new version and update the group before checking again.

With scoped builds, the check waits for a running build and reads unchanged
tables from the last compatible build. If Dipper cannot identify what to
build, it stops and tells you why. A whole-project check can cost more.

## What publishing and removing do

Drafts and checks never touch live reports. They run in the test area, which
Dipper clears when you publish or discard the draft. If your workspace deletes
expired checks, a check’s tables also go about a day after it ends. To look into
one for longer, ask Dipper to keep it for up to 14 days. **Data health** lists
what checks left behind for developers: how much space each takes and when it goes.

Publishing saves the table’s SQL and column descriptions under `transform/` in
your workspace’s files and starts a build in the warehouse. Reports that read
the table change once the build finishes.

Removing a table’s definition also starts a run that deletes the table. Dipper
refuses while anything else still reads it.

## Share a rule between models

When several models need the same calculation, or a check no single column can
say, ask Dipper to add a macro or a test. It can also change project settings,
such as whether a folder’s models are built as tables. Dipper shows you the
change before it saves the draft, then checks it by building every model away
from the tables people read. You publish it like any other draft.

## Troubleshooting

- **The check says `forbidden-dependency`.** A reporting table can’t read raw data directly.
  Only a staging model can. Point your table at the staging model instead.
- **The check found problems.** Dipper keeps your draft and lists what to fix.
  For a failed test, ask which rows failed. Duplicate product IDs are a common
  one. Fix the draft and check it again before you publish.
- **Someone changed the file outside Dipper.** Your draft is now out of date.
  Discard it and start from the current version, or it will overwrite their
  change.
- **A definition was removed but its table is still there.** Open **Data** from
  your account menu, switch to the **Models** tab (visible once your workspace
  has at least one reporting table) and choose **Clean up removed model…** when
  it’s offered. Check the table name and confirm. Dipper blocks the cleanup if
  anything still reads the table. If the cleanup run isn’t supported, ask
  whoever hosts your workspace to update Dipper Connectors.
