# Shopify discounts
`analytics_ingestion.shopify.discount_source` is a windowed source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
that lets an order's discount code be joined to the deal it stood for. The
code location registers it when `client.yaml` lists `shopify_discounts`. The
credential needs the `read_discounts` scope. If the shop limits discounts to
[markets](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Market),
also grant `read_markets` so the load can read the market IDs.

## What it loads

Dataset `raw_shopify_discounts`, three tables:

| Table | Nested tables | Kind |
| --- | --- | --- |
| `discounts` | `__tags`, `__classes`, `__buyers`, `__items`, `__countries`, `__metafields` | Windowed on `updated_at`, merged on `(shop_id, discount_id)` |
| `discount_codes` | none | Windowed, merged on `(shop_id, code_id)` |
| `discount_ids` | none | Snapshot of every discount's ID, replaced by each load; prunes `discounts` |

`discounts` holds code and automatic discounts: type, title, value, minimum,
limits, combining rules, `starts_at` and `ends_at`. Status and usage counts
are not read; `starts_at` and `ends_at` say when a discount applies. Every
child row carries its discount's keys, so no reader needs dlt's `_dlt_*`
keys. A nested table no row has needed yet is created empty, so a reader
finds it. Metafield values are collected unless the namespace can hold
credentials (`secret`, `$app:`, `multipass`, `password`, `token`).

For a code or automatic discount limited to markets, `buyer_selection` is
`DiscountMarkets`. Each `discounts__buyers.buyer_id` is then a Shopify Market
ID, not a customer ID or a shipping country. Only these discounts need extra
requests. The load checks the app's `read_markets` grant, follows every page
and checks the number of distinct market IDs against Shopify's count before
replacing the old list.

`discount_ids` lists every discount Shopify has now, which is how deletions
are found: Shopify does not list deleted discounts. When a load replaces
`discount_ids`, it deletes from `discounts` and its nested tables every
discount the list no longer names (`kit.prune`). A discount whose
`updated_at` is at or after the moment the load started is kept, since it
may have been created after the listing passed it. Codes are no child of a
discount, so they stay in `discount_codes`; staging
(`stg_shopify_discounts__discount_codes`) keeps only the codes whose discount
is in `discounts` or `discount_ids`. The snapshot keeps the codes of a live
discount that no `discounts` window has read.

To find what an order's code meant, match `discount_codes.code`. After a
discount is deleted, Shopify lets a new discount reuse its codes, so one code
can belong to more than one discount; prefer the discount whose `starts_at`
and `ends_at` cover the order.

## How it reads

ID searches start without an ID filter. Only a real page boundary adds one.
A search warning stops the read rather than accepting a possibly ignored filter.

If a key listing would delete every eligible discount row for a shop, the load fails
before pruning, and Dagster does not retry it. Check the account and the
complete key listing. If `discounts` really is empty at the source,
[confirm it](../confirm-an-empty-table.md) with `source_table_empty`.

`windowed()` is the source: the manifest above and one dlt source with a
resource per table. A load of `[start, end)` searches `discountNodes` for
discounts whose `updated_at` falls in the window, sorted by creation time, reads each
one's metafields and item lists to their last page, and merges it as Shopify
has it now; its nested rows are replaced with it. `discount_codes` reads
every redeem code of each code discount updated in the window. An app can
add codes without advancing the discount's `updated_at`, so it then lists
active and scheduled code discounts created before the window ends. A
discount created later cannot have codes in this window. For each listed
discount it reads codes newest first, through the page that reaches a code
created before the window starts. It checks the entire page. If an older
code precedes a newer one, it reads the remaining pages. The listing
carries each discount's ten newest codes, so a discount with no new code
costs no request of its own. `discount_ids` lists every discount's ID, 250
to a request, whatever the window. Any caller loads it with
`kit.windowed.load(windowed(), env, (start, end), tables)`; it imports no
orchestrator and keeps no cursor, version or evidence.

Discounts are listed by creation time (`sortKey: CREATED_AT`), since their
IDs do not follow it. A search follows its own cursor, and after 20,000 nodes,
before Shopify's 25,000-node cursor limit, a new search starts at the second
the last discount read was created (`created_at:>=`) and skips the discounts
of that second already read (`extract.listing`). A discount's codes are sorted
by ID, which for codes is numeric, and each page is a new search past the last
ID read (`id:>N`, or `id:<N` newest first). So no read relies on a cursor past
Shopify's 25,000-node limit. The source reads GraphQL with the Shopify client every
Shopify source shares (`shopify.client`), which spends Shopify's query cost
and [retries transient errors on the same page](shopify-orders.md#how-it-reads),
rather than with dlt's
`rest_api`: a discount's item lists and metafields are nested connections
that each need their own pages.

| Module | Responsibility |
| --- | --- |
| `discount_model` | Table and column declarations |
| `discount_queries` | Pinned selections and page sizes |
| `discount_parse` | Source discount and redeem code to rows |
| `discount_source` | The manifest, the reads and the dlt resources |
| `source_declaration`, `defs/sources.py` | The source's declaration, and the reference Dagster consumer built from it |

## How it runs

In this repository, the reference Dagster consumer (`kit.partitioned`) runs it:

- `raw/shopify_discounts/discounts` and `raw/shopify_discounts/discount_codes`
  are partitioned by day in the reporting time zone, from `history_start`.
  Today is a partition too, read up to the moment the run starts.
  `raw/shopify_discounts/discount_ids` is unpartitioned; a run that selects it
  replaces the snapshot.
- This load takes turns with the other [Shopify Admin API loads](shopify-orders.md)
  on the `shopify-admin` API budget.
- `shopify_discounts_load` is startable by hand for either table and any
  range of days, and is serialized on the `shopify-discounts`
  exclusive-resource tag. A run has five hours to finish, including up to
  four hours for the API reads. A failed window is retried twice.
- A `schedule` block adds `shopify_discounts_refresh_schedule`, stopped at
  first, skipping while a run of the job is active. At `hourly`, it runs an
  incremental refresh of today's `discounts` updates (plus any recoverable gap)
  from five minutes before the end of that day's last read, leaving
  `discount_codes` to `shopify_discounts_daily_audit_schedule` (which queues
  behind active loads once a day to reread yesterday and today for both
  `discounts` and `discount_codes`). At `daily` or `weekly`, the refresh
  rereads both itself with no daily audit schedule. At every cadence the block
  also adds `shopify_discounts_weekly_audit_schedule`, on while the refresh
  schedule is, which alone lists `discount_ids`, early each Sunday.
- Coverage (`shopify_discounts` in `pipelines.coverage`) moves to a window's
  end once both windowed tables have every day through it.

Backfill every day from `history_start` before turning on the schedule: orders
often use codes of discounts last changed long ago.

## Known limits

- If a discount's update time, restriction type or market count changes
  while reading its markets, the load fails and keeps the stored rows.
  Rerun the load for the new update time to read the edited discount.
- A deleted discount's codes stay in raw `discount_codes`; staging leaves
  them out once the discount is pruned.
- The codes model reads `discount_ids`, so staging has no codes until the
  snapshot first loads: with the first weekly audit, or a run of
  `shopify_discounts_load` that selects it.
- Codes an app adds to an expired code discount are not read until the
  discount changes; an expired discount cannot be redeemed.
- A code removed from a discount that is still in Shopify stays in
  `discount_codes`.
- A load reads every code of each code discount updated in its window. A bulk
  discount can hold hundreds of thousands of codes, about one request per
  250.
- A null node means the discount disappeared during the read. A missing
  node or selected field fails the load. Each code page must carry the
  requested code discount's full ID. The ID snapshot also checks that the ID
  matches the type of discount before pruning. The read checks code IDs in
  order on every page, including the first page in the listing. An empty page
  that claims more codes follow fails the load.

## Settings

In `client.yaml`, under `sources.shopify_discounts`:

- `history_start`: required; the first day of discount updates, as
  `YYYY-MM-DD` in the reporting time zone.
- `schedule.refresh`: optional; `hourly`, `daily`, or `weekly`
  ([cadences](../client-configuration.md#schedules-and-lanes)).
- `schedule.audits.daily.at`: optional quoted `"HH:MM"` time of day for
  `shopify_discounts_daily_audit_schedule` when `schedule.refresh` is
  `hourly`.

`shopify.json` in `ANALYTICS_SOURCE_SECRETS_ROOT` holds the shop domain and
Admin API token, as for every Shopify source. The raw schema is
`raw_shopify_discounts`. Local runs load
`<state root>/shopify_discounts/local/shopify_discounts.duckdb`; the pipeline
is `shopify_discounts_dlt_<environment>_<shop>`.
