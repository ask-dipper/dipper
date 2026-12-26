# 0113: Load a client's pipes by day

Date: 2026-12-26

## Status

Accepted on 2026-12-26 by the owner, asked whether custom sources should run on
the same engine as the toolkit's own. Amends
[0050](0050-load-a-clients-published-pipes-on-a-schedule.md) (cursor state,
coverage, and definitions that read only `client.yaml`) and
[0051](0051-run-a-pipes-python-in-a-process-of-its-own.md) (what the function
takes).

## Context

The toolkit's own sources load by day: a run asks for a range of days, reading
one twice is harmless, and coverage says how far the data is complete
([0058](0058-sources-are-orchestrator-agnostic.md)). A client's own pipe had a second
way. dlt kept a cursor, each run read on from it, and one asset stood for every
table.

A test that rebuilt the Squarespace source as a pipe matched the toolkit's
numbers, and showed what the second way costs. Earlier days could not be added
once a pipe had loaded, since the cursor had passed them. One bad day could not
be read again. Nothing said how fresh the data was. A column whose type changed
loaded empty, beside a new column that held the value. And the cursor needed code
of its own, for a pipe pointed at other hosts and for rows dlt could no longer
recognize.

No client had published a pipe, so nothing had to be moved.

## Decision

- **One engine loads both.** A published pipe becomes a `WindowedSource`, and
  `kit.partitioned` gives it what a source has: an asset per table, daily
  partitions, history loads, a daily audit beside an hourly refresh, and
  coverage. `client_pipes` keeps only what is a pipe's own: reading the file,
  its secrets and its hosts.
- **`incremental` says how to ask for days.** It keeps dlt's names.
  `initial_value` is the first day of history and shows how the API writes a
  time: a date, a time, or a Unix time. Each run fills `start_param` and
  `end_param` in that form. dlt gets plain parameters and keeps no cursor.
  `lag` sets how many days a run reads again.
- **Any other resource is read whole** and replaces its table, or merges into it
  if asked. A resource read through one with `incremental` is read by the same
  days. Nothing appends, since reading again would repeat every row: a resource
  read by day needs a `primary_key`.
- **An API with no end is asked once.** Without `end_param`, each read answers
  with everything since its start, so one run loads a whole history rather than
  read most of it again for each week.
- **Python takes the days too:** `def <function>(http, since, until)`.
- **A column keeps its type.** A value of another type stops the run, in a check
  as in a load, and the reason names the table and column. The pipe's file can
  declare a type under `columns`.
- **Definitions read the pipe's file,** since it names the tables and the first
  day. A pipe that can't be read keeps its job, which fails with the reason, and
  the other loads stay.

## Consequences

- A person loads, extends or reloads a pipe's history as for any source, and its
  freshness shows.
- A pipe with a table read by day needs a history load first, like a source.
- Publishing a change to a pipe needs the code location reloaded. A run uses the
  file as it is when the run starts.
- A resource whose cursor is a number, such as a growing ID, is read whole on
  every run. So is an API that can't be asked for some days.
- Reloading one old day of an API with no end reads everything since that day.
- An integer column whose later values have decimals stops the load. Declaring
  it a decimal first avoids that. A loaded table keeps its types, so changing one
  means deleting the pipe's data and loading it again.
- The cursor's state, its host-scoped pipeline names and the check of saved row
  hashes are gone.

## Alternatives considered

- **Keep the cursor, and add reloading to it.** That means building days,
  history and coverage a second time.
- **Give dlt `initial_value` and `end_value` for each run.** It keeps no cursor
  then either, but compares times as text and would drop rows whose times carry
  another offset.
