# Confirm that a source table is empty

Some tables have a companion listing of every key the source holds, such as
`discount_ids` for `discounts`. A load of the listing deletes the rows it no
longer names. When the listing would delete every eligible row, the load fails
instead and deletes nothing, because a wrong account or a broken listing looks
the same as a table that was emptied. Dagster does not retry that step.

When the listing holds nothing and the table really is empty at the source, a
person confirms it with the `source_table_empty` job
([ADR 0103](../../../docs/adrs/0103-confirm-an-emptied-source-table-through-a-reviewed-job.md)):

1. Open the source and check that it is the right account and that the table
   is empty there. For BigQuery or Snowflake, also check that no row access policy
   hides the rows from the key: that returns no rows and no error.
2. Start `source_table_empty` with the `source` as client.yaml names it, such as
   `shopify_discounts` or `bigquery.<connection>`, the `table`, such as
   `discounts`, and `mode: preview`. The run reports `rows`: how many rows of the
   table and its nested tables would go. It changes nothing.
3. Within 15 minutes, start it again with the same `source` and `table`,
   `mode: apply` and the preview's run ID as `preview_run_id`.
4. Start the source's load again. It now succeeds, and the dbt build after it
   removes the rows from reports.

The apply run reads the listing from the source again. It deletes nothing when
the source lists a row again, when the row counts differ from the preview, or while
another run of the source is queued or running. It deletes the rows in one transaction, keeps the tables, and never
retries. The rows can't be restored
from the raw tables, so load history again if the source gets them back.

A listing that holds keys, none of them loaded, is not an empty table, and the
job refuses it. Check the account. If the source replaced every row, load the
table itself so its new rows arrive before the next listing.
