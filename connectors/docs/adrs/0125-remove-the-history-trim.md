# 0125: Remove the history trim

Date: 2027-01-01

## Status

Accepted. Supersedes [0065](0065-trim-history-through-reviewed-named-jobs.md) and amends
[0115](0115-adopt-copied-history-through-a-reviewed-job.md).

## Context

`source_history_trim` deleted a Shopify source's rows from before a cutoff, in one transaction
with a receipt. That ran only on DuckDB. Snowflake is the only serving warehouse
([0123](0123-serve-clients-through-warehouse-adapters.md)), so no client could run it. It still
cost a setting, `retain_from`, two jobs, a check before every load of four sources, a second
filter in the Shopify readers, and part of `contract.json`.

## Decision

Remove `source_history_trim`, `dbt_history_trim_check`, `retain_from`, the check before a load,
and the readers' cutoffs. `client.yaml` refuses `retain_from` as it does any unknown setting.

`history_start` is the one setting for how far back a source goes. It limits what a load reads
and deletes nothing. `source_history_adopt` still refuses days before it.

## Alternatives

- **Build the trim for Snowflake.** It needs its own transaction, receipt and recovery, for a
  deletion no client has asked for.
- **Keep it for local DuckDB.** A local stack can delete its file and load again from a later
  `history_start`.

## Consequences

- To keep less history, turn the source off, run `source_drop`, and turn it on again with a later
  `history_start`. The source loads again from that day.
- A source whose history was trimmed on DuckDB keeps its rows. Nothing reads its receipts, and
  an earlier `history_start` can load the deleted days again.
