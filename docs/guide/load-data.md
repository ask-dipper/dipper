---
title: Load data
for: developers
commands: [load.list, load.start, run.wait, run.logs, run.list, warehouse.get, load.history, load.history.extend, load.history.start, load.history.cancel, load.history.trim.preview, load.history.trim.apply, load.history.trim.status, load.history.trim.rebuild]
---

# Load data

## What you get

The tool's raw rows in your warehouse, loaded once, and its past days when you want them.

## Who can do it

Developers start a load and load its history. Everyone can see the loads, how each last went,
and which past days are loaded.

## Steps

1. **Find the load.** `load.list` shows each load, what it does, where its rows land, and how its
   last run went. Check the refresh and each audit separately. A successful refresh
   does not fix a failed weekly audit. Select the failed run to see why it stopped.
2. **Start it.** `load.start` runs it once. With no settings, it brings the tool up to date from
   where the last run stopped. A load that keeps its tables by day (`byDay` in `load.list`) reads
   its whole tables and catches its days up from the last one loaded. Its first load is a history
   load from its first day, then `load.start`. A byDay load that has never loaded its days, or is
   more than a week behind, refuses `load.start` and needs `load.history.start` first.
3. **Wait for it.** In Dipper's chat, the conversation shows the run and how it stands while Dipper
   waits, Dipper says in the conversation when the run ends, and the agent carries on. Elsewhere, `run.wait` answers when the run ends, and the CLI's `--wait` option
   waits on the command line. `run.logs` shows what it is doing or why it failed.

`warehouse.get` says which warehouse your data is in.

### Load history

If the days you need are earlier than the load’s first day, a Developer can open **Data health →
History → Extend history…** where it is offered, or ask Dipper to move the start date earlier.
Saving does not load anything. Use **Load history** separately to request the missing days.

A load that keeps its tables by day can load its past days too. Turning a tool on doesn't load
them: it is a step of its own, and the first one for that load. Until its days are loaded, or when
it is more than a week behind, `load.start` refuses and asks for a history load.

1. **See what is missing.** `load.history` shows the load's first and last day, how many days are
   loaded, and the spans that are missing.
2. **Load them.** `load.history.start` loads every day of the load, or the days you name. Days
   already loaded are left out unless you ask to load them again.
3. **Let it run.** Dagster loads a few days a run, and each run waits its turn, so a long history
   takes hours. The load's schedule skips its refreshes until it ends. `load.history` shows how far
   it got. When the agent started it in chat, the conversation shows how many days have loaded.
4. **Stop it if you need to.** `load.history.cancel` stops it. The days it loaded stay loaded.

On the Data health page, a load that keeps its tables by day has a **History** button under its
name. It opens the load's days as a strip and in words. Developers pick the days from and to there,
see how many days and runs that is, and start it with the button that names the days. While it
runs, the dialog shows how far it got, with Cancel, and the button shows the share of days loaded.

A load that reads its tool whole each run has no past days: `load.start` brings it up to date.

### Trim older source history

In **Data health → History → Trim older data**, a Developer picks the first date to keep and
previews a supported source. If History says the source lacks trim warnings, upgrade Pipelines first.
The preview shows the source’s warnings, counts rows and checks that rebuilding the
reporting models will remove their copies. Review both results before selecting **Delete before**
the named date. You can do the same in chat. They are separate steps. Dipper keeps your model
definitions, credentials, schedules, and loaded rows on or after the cutoff. It cannot restore
older rows to current tables or reports. Backups and DuckLake snapshots keep their usual
retention.

Shopify Orders uses the order date, not when Shopify last updated it. An older order and its linked
refunds are removed together. Some returning customers will count as new, and reports can no longer
compare against removed years. Sessions, landing pages, and inventory history use the report day.
Shopify products, current inventory, and Google Sheets are snapshots, so leave them alone. That
includes a Sheets tab that keeps daily snapshots: nothing trims its past days yet.

To keep data from 2026 onward, use January 1, 2026. Review the preview for each dated source and check
the reporting impact with whoever uses the new-vs-returning and year-over-year figures. If the trim
is not verified, loads pause for that source. Once the trim run ends, reopen **History** and select
**Preview trim again** to review and confirm the saved cutoff. If the preview finds a receipt, the
rows were already removed: start or retry the reporting build without confirming another deletion.

Reopen **History** at any time to see the latest saved trim, its receipt, and the linked build. If the
build fails, **Retry reporting build** does not repeat the deletion. Use **Load history** only for
missing dates; if sessions or landing pages start in July, you can first extend them to January and
request only the missing days Shopify still offers.

## What changes and where

Rows are added to the warehouse, in the place `load.list` names for that load. A history load
puts its days in the same place. Nothing in your brand's repo changes.

## If it goes wrong

- **It finished in seconds and loaded nothing.** The schedule's start is probably in the future,
  or there was nothing new. `run.logs` shows what the run read.
- **You need older data.** Load its history, as above. A load whose tables aren't kept by day
  has none to load.
- **A history load won't start.** Only one runs for a load at a time. `load.history` names the
  one running, and `load.history.cancel` stops it.
- **Some days failed.** `load.history` counts them, and lists them among the missing days. Start a
  history load again: it loads only the days still missing.
- **A load isn't in the list.** Only loads that are safe to start by hand are listed.
  `run.list` shows everything that is running, listed or not.
