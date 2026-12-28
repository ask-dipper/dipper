# Gumroad

`analytics_ingestion.gumroad` is a windowed source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
for Gumroad's v2 REST API. The code location registers it when `client.yaml`
lists `gumroad`.

## What it loads

Dataset `raw_gumroad`:

| Table | Content | Kind |
| --- | --- | --- |
| `sales` | Sales with prices, Gumroad and processor fees, taxes, refunds, disputes, subscriptions and UTM attribution | Windowed on `created_at`, merged on `id` |
| `payouts` | Completed, payable, pending and failed payouts (excluding the unpaid upcoming balance entry whose `id` is null) | Windowed on `created_at`, merged on `id` |
| `products` | Products in the seller's catalog with base pricing, membership settings, categories and tags | Snapshot: read in full and replaced |
| `subscribers` | Membership subscribers across every product | Snapshot: read in full and replaced (parent: `products`) |

Each table keeps only the columns declared in `gumroad.tables`, with their
declared types. Sale and product amounts load in currency minor units
(cents for most currencies, whole units for zero-decimal currencies such as
JPY); payout `amount` loads as an exact decimal in whole currency units, as
Gumroad returns it. Card details, license keys, postal codes, custom checkout
fields, reviews, affiliate emails and bank/PayPal account details are not
declared and never load. Fields Gumroad adds are dropped until declared.
Times are UTC.

Offer codes, variant categories and per-payout CSV transaction lines are not
loaded.

## How it reads

Coverage ends at the earlier of the UTC window end and the start of the read.

`source.GUMROAD` is the source: the manifest above and one dlt `rest_api`
config for `https://api.gumroad.com/v2/`, authenticated with
`Authorization: Bearer <access_token>`. Every list pages with Gumroad's
`next_page_key` cursor sent back as `page_key`. `subscribers` resolves
`product_id` from `products` and passes `paginated=true` so Gumroad returns
cursor pages; when asked for `subscribers` alone, dlt reads `products` to
resolve IDs without storing `products`.

Gumroad filters `sales` and `payouts` by calendar date (`after` and `before`,
`YYYY-MM-DD`). Each request pads the UTC window by two calendar days on both
ends so both exclusive date bounds and any seller time zone offset stay
covered; merge on `id` makes the overlap harmless. `payouts` passes
`include_upcoming=false` and drops only records whose explicit `id` is null
(a record missing the `id` key fails the load). Any HTTP 200 response without
`success: true` and its expected list fails the read without quoting provider
text. dlt retries 429s and server errors with backoff.

Any caller loads it with `kit.windowed.load(GUMROAD, env, (start, end), tables)`;
it imports no orchestrator and keeps no cursor.

## Late changes and deletes

- **Refunds, chargebacks, disputes and cancellations.** Gumroad filters
  `sales` by `created_at`, not update time. Each refresh rereads the last
  three days plus today, and the weekly audit rereads the last 35 days so
  late refunds, chargebacks, disputes and subscription cancellations merge
  into raw at their latest state.
- **Payout settlement.** Payouts transition from `payable` or `pending` to
  `completed` (setting `processed_at`) or `failed`. The same 3-day refresh
  and 35-day weekly audit reread picks up those transitions.
- **Deletes.** `products` and `subscribers` are replaced by each load, so
  products or subscribers Gumroad no longer lists leave raw.

## How it runs

In this repository, the reference Dagster consumer (`kit.partitioned`) runs
it in the `daily` lane (matching Gumroad's day-level `after`/`before` filter
and creation-date semantics):

- `raw/gumroad/sales` and `raw/gumroad/payouts` are daily-partitioned in the
  client's reporting time zone, from `history_start` through today.
- `raw/gumroad/products` and `raw/gumroad/subscribers` are unpartitioned
  snapshots; every run that includes them reads them in full.
- `gumroad_load` is startable by hand for any tables and days, serialized on
  the `gumroad` exclusive-resource tag.
- A `schedule` block adds `gumroad_refresh_schedule` (stopped at first),
  rereading the last three days and today plus both snapshots, and
  `gumroad_weekly_audit_schedule`, rereading the last 35 days of `sales` and
  `payouts` early on Sunday.

## Settings

In `client.yaml`, under `sources.gumroad`:

- `history_start`: the first day of sales and payouts, `YYYY-MM-DD`, in the
  reporting time zone.
- `schedule.refresh`: optional; `daily` or `weekly`.
- `schedule.audits.weekly.at`: optional quoted `"HH:MM"` time of day for
  `gumroad_weekly_audit_schedule` on Sunday.

`gumroad.json` in `ANALYTICS_SOURCE_SECRETS_ROOT` holds `access_token`
([credentials](../credentials/gumroad.md)). Local runs load
`<state root>/gumroad/local/gumroad.duckdb`.

## Known limits

- Refunds, chargebacks or payout status changes that happen more than 35 days
  after a sale or payout was created require a manual reread of those days
  because Gumroad's API has no `updated_at` filter.
- `subscribers` issues at least one request per product in the seller's
  catalog on every snapshot read.
