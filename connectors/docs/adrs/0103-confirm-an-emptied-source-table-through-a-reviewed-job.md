# 0103: Confirm an emptied source table through a reviewed job

Date: 2026-12-24

## Status

Accepted. Follows [0061](0061-delete-data-through-named-jobs.md) and
[0065](0065-trim-history-through-reviewed-named-jobs.md).

## Context

A snapshot that lists every key of a windowed table deletes the rows the source
no longer has. It refuses when none of the eligible rows is listed, because a
wrong account or a broken listing looks like that too. A table that its source
really emptied looks the same, so every later load of the listing failed, each
attempt read the whole listing again, and the deleted rows stayed. The only way
past it was to delete the whole source.

A minimum row count before the refusal applies would be simpler, but it would
leave small tables unprotected, and they are the ones most often emptied.

## Decision

`source_table_empty` previews and applies a person's confirmation that one table
is empty. It takes a source and a table by their configured names, and accepts
only a table that a declared snapshot of that source prunes. It takes no SQL or
relation names.

- A preview refuses unless the last listing in the warehouse is empty. It reports
  the rows of the table and its nested tables that would go, and changes nothing.
- An apply names a successful preview of the same source and table, at most 15
  minutes old. It holds the source's exclusive resource, reads the listing from
  the source again, and deletes in one transaction only if the listing is still
  empty and the counts equal the preview's. Otherwise it deletes nothing. It keeps
  the tables, and rows changed since it started.
- The job has no retries. A confirmation changes no setting: the next listing
  that would delete a whole table is refused again. A used preview can be applied
  again within its 15 minutes, since each apply still needs the source to be
  empty and the counts to match.

A load refused this way fails without a retry. When the listing is empty, the
error names this job, and its failure metadata gives `refusal_kind:
source_emptied`, the source and the table, so a tool can offer the preview.

Unlike a history trim, this changes no client setting, so it needs no client
commit, dbt project check or stored receipt. The next successful load of the
source starts the dbt build, as it does after any other prune.

## Consequences

- A listing that holds keys, none of them loaded, still can't be confirmed. That
  is how a wrong account looks, and loading the table's new rows clears it.
- An empty wrong account passes the second read. The person confirms the account,
  and the error, the preview guide and the source pages ask for that first.
- After an apply, reports keep the rows until the next load and build succeed.
- The second read proves nothing if a source answers an error as an empty list.
  So a listing that prunes fails when a page lacks its list, or is empty but not
  the last. No empty Postscript page has been seen live, so its ordinary listing
  accepts one with its paging fields but no list, or that says more follow.
  Applying accepts neither.
