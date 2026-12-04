---
title: When something goes wrong
for: developers
commands: [run.list, run.get, run.logs, source.pipe.get, source.pipe.diagnose, source.pipe.diagnose.get, draft.check.get, warehouse.query]
---

# When something goes wrong

## What you get

A place to start from what you see.

## Who can do it

Developers. Everyone can see what is running.

## Steps

| What you see | Likely cause | What to do |
| --- | --- | --- |
| "Loads aren't set up" or "Sources aren't set up" | This workspace has no loading service connected | Ask whoever hosts your Dipper |
| A run stays queued | A longer run is ahead of it | `run.list` names it. Wait, or cancel what is ahead |
| A load finished at once with no rows | The schedule's start is in the future, or nothing was new | `run.logs` shows what it read |
| A load failed | The tool answered with an error, refused the key, or the connector asks for the wrong thing | `run.get` gives the reason: the step that failed and, for a refused request, the status code and what the tool said. `run.logs` has the rest |
| A connector you built keeps failing | The tool is down, or it changed | `source.pipe.get` shows how the connector is set up. `source.pipe.diagnose` tries it now into a test area, without touching the load or its schedule, and `source.pipe.diagnose.get` says what came back |
| A test load failed | The tool refused the key, or an address isn't on the connector's list | `run.logs`, then fix the draft and test again |
| A table's check failed | Something the table must say is missing, or the SQL is wrong | `draft.check.get`, then `run.logs`. For a failed test, a developer asks which rows fail it, and `warehouse.query` reads them |
| A new load doesn't appear | The loading service didn't pick up the change | Dipper undoes the change and says why. Try again once that is fixed |
| No "As of" | See [Freshness](freshness.md) | |
| You are told a developer does this | Building takes the developer role | Ask an admin to give you the role, or a developer to do the step |

## What changes and where

Nothing.

## If it goes wrong

If none of this fits, tell Dipper what you see. It reads the run's log and says what it shows.
