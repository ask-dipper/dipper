# Adopt history copied from another pipeline

If another dlt pipeline already loaded a source, copy its raw tables instead of
reading all of that history from the source again. A load can go on from the copy
once Dagster knows which days it holds
([ADR 0115](../../../docs/adrs/0115-adopt-copied-history-through-a-reviewed-job.md)).

1. Turn the source on in client.yaml, with `history_start` at the first day the
   copy holds. Leave its schedule off.
2. Copy the tables into the source's raw dataset, such as `raw_fairing`, as the
   role that loads it. On Snowflake, a zero-copy clone is quickest. Copy
   `_dlt_loads` too if a model reads it, but not `_dlt_version` or
   `_dlt_pipeline_state`, which hold the other pipeline's own state.
3. Find the last day the copy holds in full. It must have ended, in the reporting
   time zone, before the other pipeline's last load began. Get the days from the
   old pipeline's own run records. The rows can't tell you: a day with some rows may
   be read only in part, and a day with none may be quiet.
4. Start `source_history_adopt` with the `source`, `first_day`, `last_day` and
   `mode: preview`. Name `tables` only to adopt some of them. The run checks each
   table's columns, types, keys and nested rows, and reports its `rows` and the
   `empty_days` in which it has none. It changes nothing.
   `unchecked` says what it could not check. `days` means the table's window column
   does not hold dates or timestamps, so look for missing days yourself. `columns`
   means the source declares no columns, so compare the copy's with a new load's.
   `absent_tables` are nested tables the copy doesn't have. That is fine if the
   old pipeline never had rows for them. If it kept those rows in a table of
   another shape, load that history from the source instead.
5. Compare the copy with the original tables. The run sees only the copy, so it
   can't tell that rows are missing.
   - Compare each table's `rows` with the original's count, nested tables too. A
     nested table with 0 rows may be a copy that stopped early.
   - Compare each table's full list of keys, both ways: no key of the original may
     be missing from the copy, and none may be in the copy alone. Equal counts can
     hide different rows. Use the primary key for a table, and `_dlt_id` for a
     nested one.
6. Look for days the other pipeline missed or read only in part. Some empty days are
   quiet, and some were missed. A day with rows may still be partial, and the run
   can't tell, so check the days of a failed or interrupted load in the old
   pipeline's records. Put every missed or partial day in `leave_out`, and preview
   again.
7. Within 15 minutes, start it again with the same settings, `mode: apply` and the
   preview's run ID as `preview_run_id`. If the row counts, empty days, absent
   tables or what could not be checked changed since the preview, it records
   nothing: preview again. On PostgreSQL, Dagster saves up to 250 days of one
   table at a time. If recording stops, preview again and apply the same dates.
   Days already recorded keep their original records.
8. If you left days out, load those days as history.
9. Start the source's load. It reads on from the last adopted day. It refuses while
   a day is unloaded that is too old for one run to reach. How far back a run
   reaches depends on the source: two days for some Shopify sources, weeks for
   others. If it refuses, load history from the day it names.

Only the tables that load by day need this. A snapshot's next load reads it in full.

If you trimmed the source's history, a run refuses what a load would: a
`retain_from` whose trim has not run, or one lowered or removed after its trim. It
also refuses a copy with rows from before the cutoff. Take those rows out of the
copy, not the original.

If the preview says a table lacks a declared column, the other pipeline never
loaded it. Load that table's history from the source instead, or add the column
yourself if having no value for the old rows is acceptable. Never do that for a
column whose name starts with `_dlt_`: a load finds the rows it replaces by those,
so empty ones would leave old rows beside the new.

If the preview refuses a column, or rows whose `_dlt_` ids repeat or don't match,
fix the copy, not the original:

- **Repeated `_dlt_id`:** the table was probably copied twice. Copy it again into an
  empty table.
- **A timestamp without a time zone:** rebuild the column with one, reading the old
  values as UTC only if the other pipeline wrote them in UTC. Otherwise staging
  would put rows on the wrong day.
- **A `NOT NULL` column:** drop the constraint. The source can leave the column
  empty, or doesn't load it at all, so its next load would fail.
- **Columns that differ only in case**, such as `EMAIL` and `"email"` on Snowflake:
  a load can't tell them apart and fails, even if the source declares neither. Find
  which one holds the values, move them into the upper-case column if the source
  loads it, and drop the other.
- **Shorter text than its declared column:** the Snowflake column is a `VARCHAR`
  with a limit, and a longer value would fail the load. Widen it with
  `alter table ... alter column ... set data type varchar(16777216)`. The check
  can't judge the text columns of a source that declares none, or the `_dlt_`
  columns, so compare those lengths with a new load's yourself.
