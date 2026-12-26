# Adopt history copied from another pipeline

If another dlt pipeline already loaded a source, copy its raw tables instead of
reading all of that history from the source again. A load can go on from the copy
once Dagster knows which days it holds
([ADR 0110](../../../docs/adrs/0110-adopt-copied-history-through-a-reviewed-job.md)).

1. Turn the source on in client.yaml, with `history_start` at the first day the
   copy holds. Leave its schedule off.
2. Copy the tables into the source's raw dataset, such as `raw_fairing`, as the
   role that loads it. On Snowflake, a zero-copy clone is quickest. Copy
   `_dlt_loads` too if a model reads it, but not `_dlt_version` or
   `_dlt_pipeline_state`, which hold the other pipeline's own state.
3. Find the last day the copy holds in full. It must have ended, in the reporting
   time zone, before the other pipeline's last load began.
4. Start `source_history_adopt` with the `source`, `first_day`, `last_day` and
   `mode: preview`. Name `tables` only to adopt some of them. The run checks each
   table's columns, types, keys and nested rows, and reports its `rows` and the
   `empty_days` in which it has none. It changes nothing.
   `absent_tables` are nested tables the copy doesn't have. That is fine if the
   old pipeline never had rows for them. If it kept those rows in a table of
   another shape, load that history from the source instead.
5. Look at the empty days. Some are quiet, and some are days the other pipeline
   missed. Put the missed ones in `leave_out`, and preview again.
6. Within 15 minutes, start it again with the same settings, `mode: apply` and the
   preview's run ID as `preview_run_id`.
7. If you left days out, load those days as history.
8. Start the source's load. It reads on from the last adopted day. It refuses while
   a day left out more than a week ago is still unloaded.

Only the tables that load by day need this. A snapshot's next load reads it in full.

If the preview says a table lacks a declared column, the other pipeline never
loaded it. Load that table's history from the source instead, or add the column
yourself if having no value for the old rows is acceptable.
