# Choose a SQL merge key before turning on a windowed table

Ask the owner what one **row** represents. A key must be stable, non-null
and identify one business row for the entire history, not just within the
window you checked. For a shipment of one line, use
`primary_key: [order_id, line_id, shipment_id]` if those fields together
have that property. A line can ship in two boxes.

1. Compare a representative input with groups by the candidate key **before**
   loading, with the [key check](#run-the-key-check). It counts input rows, rows
   with a null in the key, distinct groups, excess rows (rows minus groups) and
   groups with more than one row. Check adjacent and overlapping windows
   together, including corrections.
2. Examine the groups with more than one row. Compare all business fields,
   including exact amounts and event time. Distinguish repeated delivery of the
   same fact from independent facts and later versions. Check older history
   and the source contract. A sample cannot establish uniqueness.
3. Compare input to raw in both directions by business key, multiplicity,
   quantities and exact totals. Replay a window, apply a correction and check
   deletion separately. A distinct listing of keys proves **presence**, not
   uniqueness. A unique staging table after a merge proves nothing about loss.
4. If identity is uncertain, do not enable a key-based merge. A complete
   snapshot preserves repeated rows. A generated row number can change on
   replay; choosing the newest row can discard a legitimate shipment.

To see the rows behind the counts, query the source yourself. This query
returns repeated keys and keys with a missing component, even on a single row:

```sql
select order_id, line_id, shipment_id, count(*) as row_count
from shipments
group by order_id, line_id, shipment_id
having count(*) > 1
    or order_id is null or line_id is null or shipment_id is null;
```

## Select a snapshot

For BigQuery and Snowflake, configure either or both settings under the table:

```yaml
tables:
  items:
    columns: [id, price]
    row_filter: {column: kind, equals: "stock"}
```

This reads only `id` and `price` for matching rows. The source compares `kind`
with one bound, nonblank text value using its own equality rules. Nulls do
not match. Settings are committed, so never use a secret. Omit `columns` to
load every field (including `kind`); omit `row_filter` to load every row.
Use distinct top-level names as reflected by the driver, not paths, aliases
or expressions. Selecting a record selects its contents. Check spelling
and case: a missing column or names that collide in raw fail the load.
Projection can reduce bytes scanned; a filter alone need not reduce cost.

A replacement snapshot drops rows that no longer match. With
`keep_history: true`, earlier reads stay. A retry of the same selection
and window replaces only that window's copy, even if no rows now match.
Choose the selection before loading. Changing it cannot erase old data. Neither
setting goes with `window_column`, `primary_key` or `prune_deletes`:
a row leaving a filter might otherwise survive a windowed merge.

## Keep each capture

Set `keep_history: true` to keep a snapshot for each read. The merge key,
`_snapshot_at`, is the requested window end in UTC. For a scheduled run the
reference consumer uses its scheduled time. A 10:00 run that starts at 10:07
reads the data available at 10:07 and labels it 10:00. This is **not** a
historical query. An automatic retry replaces only that 10:00 capture,
even if the new result is empty. A skipped tick creates no capture.

After downtime Dagster can recover the most recent missed tick. That is a
scheduled run too, even if it is hours late. Compare the materialization's
`read_started_at` (when the successful attempt began reading the source)
with `window_end` (the capture time). Don't use a late observation as proof
of the balance at the scheduled time. Coverage never passes the capture
time on the strength of this read.

Run now and a manual re-execution use their own run start with subsecond
precision. A step retry or automatic restart keeps the same capture time.
Manual reads don't backfill a missed capture. Loading older days of a
windowed table on the same connection does not read this snapshot.

## Run the key check

Start the job `bigquery_key_check` or `snowflake_key_check` by hand before you
list the table with a `window_column`. The connection must be in `client.yaml`;
the table need not be. No load ever runs it. On a listed snapshot, the
check also applies its `row_filter` and accepts only selected key columns.
The range column may be outside the projection. Those counts say nothing
about a future unfiltered merge. Unlisted tables have no filter.

| Setting | Value |
| --- | --- |
| `connection` | The connection's name, such as `vendor_export` |
| `table` | The table's name at the source |
| `primary_key` | The candidate columns, such as `order_id, line_id, shipment_id` |
| `window_column` | The date or timestamp column that picks the rows |
| `first_day`, `last_day` | The days to read, both included, in the reporting time zone |

The run reports these counts as run metadata, and never a key or another value
of a row:

| Count | Meaning |
| --- | --- |
| `input_rows` | Rows in the range. With 0, the check says nothing about the key |
| `null_key_rows` | Rows with a null in any key column. A key must have none |
| `groups` | Distinct keys, a null counting as a value |
| `excess_rows` | Rows a merge on the key would not keep |
| `colliding_groups` | Keys that more than one row holds |

It loads, prunes and changes nothing, and it finishes normally whatever it
finds: an excess row may be an exact copy, which a merge is right to collapse.
Look at those rows at the source, then decide.

- **It costs an extra read.** One query reads and groups every row in the range.
  BigQuery bills the bytes scanned, up to the whole table when the window column
  does not limit the partitions read. Snowflake bills the warehouse's time.
  Start with a few days.
- **A clean range proves only that range.** Two rows with one key can lie in
  different windows, and the later load then replaces the first. Check a range
  that spans several windows, and read the source's contract.

## Reproduction

In the ingestion check image run
`pytest -n 0 tests/test_sql_grain.py tests/test_sql_key_check.py`. Both SQL adapters use a local SQLite
source, the real dlt merge and DuckDB. Both input orders and a repeat of the
first window exercise order 200, line 7, shipments A (12.25) and B (8.75).
Snapshot counts group by shipment for comparison only, not for loading.

| Input | Key | Rows / groups / excess / colliding groups | Raw rows | Raw amount |
| --- | --- | --- | ---: | ---: |
| A, B | Order and line | 2 / 1 / 1 / 1 | 1 | 12.25 or 8.75 |
| A, B | With shipment | 2 / 2 / 0 / 0 | 2 | 21.00 |
| A, B | Full snapshot, no merge | 2 / 2 / 0 / 0 | 2 | 21.00 |
| A, B, exact copy of A | Order and line | 3 / 1 / 2 / 1 | 1 | 12.25 or 8.75 |
| A, B, exact copy of A | With shipment | 3 / 2 / 1 / 1 | 2 | 21.00 |
| A, B, exact copy of A | Full snapshot, no merge | 3 / 2 / 1 / 1 | 3 | 33.25 |
| B corrected to 9.25 next window | Order and line | 1 / 1 / 0 / 0 | 1 | 9.25 |
| B corrected to 9.25 next window | With shipment | 1 / 1 / 0 / 0 | 2 | 21.50 |
| Only B listed after deletion | Order and line, prune | 1 / 1 / 0 / 0 | 1 | 9.25 |
| Only B listed after deletion | With shipment, prune | 1 / 1 / 0 / 0 | 1 | 9.25 |
| Only B reread after deletion | With shipment, no prune | 1 / 1 / 0 / 0 | 2 | 21.50 |

**Decision:** the narrow key loses a real row. Never depend on which row
survives. Keep the existing exact-copy behavior. Prefer an explicit preflight
diagnostic, the [key check](#run-the-key-check), over a default scan or
automatic key inference. It costs another read and aggregation, but can stop
the developer before a destructive merge and shows counts without row values.
It cannot prove identity across windows or decide which version is valid.
These results do not qualify either live service.
