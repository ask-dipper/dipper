---
title: Connect a tool
for: developers
commands: [source.list, source.tables, source.key.form, source.add, source.table.options, source.table.estimate, source.table.add, source.table.remove, source.table.data.remove, source.remove, source.pipe.remove, source.data.remove, source.declare, source.key.remove, draft.discard, cube.remove, dbt.remove, run.wait, run.cancel, load.history.extend, load.history.start]
---

# Connect a tool

For a tool Dipper already knows, such as Shopify, Klaviyo, or Google Ads.

## What you get

The tool is switched on for your brand, with a schedule that is ready but off.

## Who can do it

Developers.

## Steps

1. **See what Dipper knows.** `source.list` shows every tool in the library, whether it is on, and
   what each one needs. If your tool isn't there, [build a connector](build-a-connector.md).
   `source.tables` shows the tables a tool gives you and their columns, so you can ask "does
   Shopify give us order tags?" before or after you switch it on.
2. **Enter the key.** `source.key.form` shows a form in the chat. The form names the addresses the
   key will be sent to. Type the key into the form, never into the chat.
3. **Switch it on.** `source.add` takes how often it should refresh, and for some tools a few
   settings, such as a shop's id. Dipper asks for each one. It never guesses them.

Then [load the data](load-data.md).

**For BigQuery,** ask “How much data would reading orders from retail last week scan?”
For a table already on that connection, `source.table.estimate` asks BigQuery to estimate
one read without loading rows. The separate deletion check, if used, reads keys across
all dates. A shorter period can scan just as much data. An upper bound is not a bill.
If the estimate is waiting, give Dipper its run ID to check it rather than starting another.

**For Google Sheets,** you set up one connection at a time. Each connection has a name you
choose, such as catalog, its own Google key, and its own group of tabs. Give Dipper the
connection's name, the spreadsheet's link, and the name of each tab you want. Share the
spreadsheet with the Google account whose key you entered for that connection first.

- `source.table.options` lists the spreadsheet's tabs. Dipper saves each tab by its ID, the number
  after `gid=` in the tab's link, so you can rename a tab in Google and it still loads.
- `source.table.add` adds another tab once the connection is on, such as "also load the Prices
  tab of this spreadsheet into catalog as prices". Each tab loads into a table of its own, with a
  name you choose.
- Each load replaces the table with the tab as it is then. If you want to see how a tab looked on
  past days, ask Dipper to keep daily snapshots when you add it. It then keeps one copy per day.
  You choose this when you add the tab and can't change it later: add the tab again under a new
  table name instead.
- If you want to see how each row changed over time, and the tab has a column that names each
  row, ask Dipper for a snapshot of the tab's table when you [shape tables](shape-tables.md).
- `source.table.remove` stops loading one tab, such as "stop loading the prices tab". The rows it
  already loaded stay in the warehouse. To stop loading every tab, turn the connection off.
- `source.table.data.remove` deletes the rows a removed tab loaded, such as "delete the old
  prices tab's rows". Dipper asks you first. This can't be undone. The connection's other tabs
  are untouched, and you can then use that table name for a new tab.

**For a BigQuery or Snowflake connection,** the same commands add and remove one table at a
time, such as "also load the returns table from the warehouse connection". Tell Dipper the
table's name there and what it asks about it.

**To turn a tool off,** ask Dipper in the chat, such as "turn off Shopify orders". Dipper asks you
first, then turns it off with `source.remove`. Never edit `client.yaml` by hand.

**To delete what a tool loaded,** or to start it over, turn it off first, then ask Dipper, such as
"delete the Item Master sheet's data". Dipper asks you first, then `source.data.remove` has
Pipelines delete its raw tables, its cleaned tables, and its record of what it loaded. This can't be
undone. Turned on again, the tool loads from the start, as far back as the tool still has its data.
Its key stays saved.

**To remove a tool completely,** with everything made on it, ask Dipper, such as "remove the Item
Master sheet completely". Dipper takes these steps in order and asks you before each one:

1. `draft.discard` for each draft that reads the tool.
2. `cube.remove` for each cube on its tables, if you want those gone too.
3. `dbt.remove` for each table that reads it, starting with the tables nothing else reads.
4. `source.remove` to turn the tool off, or `source.pipe.remove` for a connector you built.
5. `source.data.remove` to delete the data it loaded.
6. `source.key.remove` to delete its key, if you want that gone too.

Each step is a change of its own. If one fails, Dipper tries that step again, and the steps before
it stay done.

## What changes and where

- The key is saved for the loads to read. Dipper remembers only that it is set, who set it, and when.
- One block for the tool is added to `client.yaml` in your brand's repo, under your name.
- Turning a tool off takes its block back out of `client.yaml`, under your name. For a Sheets tab
  or a BigQuery table, the same change deletes the file `source.declare` wrote to tell dbt about
  its raw tables. Its loads and schedule stop, and its cleaned tables stop updating. The data it
  already loaded stays in the warehouse until you delete it, and its key stays saved, so you can
  switch it back on later.
- Deleting a tool's data is a run in Dagster that Pipelines does, and `run.wait` waits for it. Its
  raw and cleaned tables, its record of where it stopped, and its freshness go. Its past runs stay
  listed, as a record.
- Removing a key deletes it from the keys folder. Switching the tool back on then takes entering
  the key again.

## If it goes wrong

- **"Its key isn't set."** Fill in the form first. A tool can't be switched on without its key.
- **The schedule's start is wrong.** A start too late leaves out older days: `load.history.extend`
  moves it earlier, and `load.history.start` then loads those days. No command moves it later yet.
  A start in the future makes loads finish with nothing read; tell the person who hosts your
  Dipper, who edits `client.yaml`.
- **A key shows as set for a tool you don't use.** On a shared machine the keys folder is shared.
  It does no harm.
- **Dipper won't remove a key.** A tool that is still on reads it, and its loads would stop.
  Turn that tool off first with `source.remove`.
- **Dipper won't turn a tool off.** Something still needs it. Dipper names what:
  - One of your brand's tables reads its cleaned tables. Change that table first, or set it to
    turn off with the tool, as Dipper's message says.
  - One of your brand's tables reads its raw tables, such as a staging table on a Sheets tab.
    Remove that table first with `dbt.remove`, after the tables that read it.
  - A load of the tool is waiting or running. `run.cancel` stops it, or wait until it ends.
- **"Upgrade Pipelines first."** Your Dipper runs an older version of the loads, which lists
  a tool's tables another way. Whoever hosts your Dipper upgrades it.
- **Dipper can't list a spreadsheet's tabs.** Share the spreadsheet with the Google account whose
  key you entered, then ask again.
- **Dipper won't add a tab.** The table name is taken, by another tab of the connection or by a
  table a removed tab left behind. Choose a new name, or ask Dipper to delete the removed tab's
  rows first.
- **Dipper won't remove a tab.** One of your brand's tables or snapshots reads it, or its load is
  waiting or running. Dipper names what, and the command that clears it. A connection's last tab
  stays: turn the connection off instead.
- **Dipper won't delete a tab's rows.** The tab still loads: remove it first. Or the connection
  is off: delete the connection's data instead. Or its load is waiting or running: `run.cancel`
  stops it, or wait until it ends.
- **Dipper won't delete a tool's data.** The tool is still on: turn it off first. Or one of its
  loads is waiting or running: `run.cancel` stops it, or wait until it ends.
