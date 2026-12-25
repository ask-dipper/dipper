# 0107: Declare each raw column once

Date: 2026-12-25

## Status

Accepted under the owner's request of 2026-12-25 to cut code that costs upkeep
and adds little.

## Context

A raw column was written down four times: in ingestion's Python, in ingestion's
schema snapshot, in the dbt source YAML with a type, a description and a
personal-data mark, and in `source_fields.json`, a list of the names in that
YAML. Three checks kept the copies' names equal. The YAML alone came to about
16,000 lines, most of the transformations package, and adding one column
meant editing every copy.

The checks compared names, not types. When this record was written, 13 columns
of Shopify orders had a type in the YAML that ingestion does not load.

Four things read the YAML's columns: the client check, which builds empty raw
tables from them; `union_connections()`, which selects them by name; the
personal-data rule, which required a mark on each; and four staging tests. No
code read a raw column's mark or description. Staging, which is where a raw
column first reaches a reader, declares both again for every column it exposes.

## Decision

- **Ingestion declares raw columns.** `scripts/raw_columns.py --write` builds
  `raw_columns.json` in the transformations package from ingestion's snapshots:
  each column's name and SQL type. The shared check fails when it is out of date.
- **A toolkit source's YAML names tables and what they hold.** It lists no
  columns, except the names a `meta.connections` source needs for
  `union_connections()`. A model check compares those names, and every table,
  with the file.
- **The client check builds its raw tables from the file**, so its types are the
  ones ingestion loads.
- **A raw column of the toolkit carries no personal-data mark.** Every staging
  column still does, and so does every column of a client's own source.
- **Each source has its own snapshot.** The two files that several ShopifyQL
  report sources shared, and the index that said which, are gone.

## Consequences

- Adding a raw column means declaring it in ingestion, running two commands and
  using it in staging.
- The dbt documentation page shows a raw column's name and type from the
  warehouse, without a description. Its staging column keeps one.
- 185 raw columns were marked as personal data. Staging SQL names all but 7 of them,
  and each column it exposes has its own reviewed mark. The 7 (Klaviyo's `contact_information`,
  `organization`, `title` and `image`, and Okendo's `reviewer__avatar_url`,
  `reviewer__attributes` and `reply__raw_body`) load and no staging model reads
  them. A model that starts to must mark them.

## Alternatives considered

- **Generate the YAML's column lists.** Rejected: it keeps the 16,000 lines for
  readers that don't exist.
- **Keep the marks on raw columns, in ingestion.** Rejected: nothing reads them,
  and a mark no check uses goes stale unseen. If raw tables get their own access
  rules, mark the columns there, where the rule reads them.
