# Squarespace

`analytics_ingestion.squarespace` is a windowed source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
of one Squarespace site's store. The code location registers it when
`client.yaml` lists `squarespace`.

It was built from Squarespace's published API reference and first read a live
site in December 2026. That site showed how the lists really page
([how it reads](#how-it-reads)); the offline tests page the same way. Check a new
site's [first load](#check-a-first-load) too.

## What it loads

Dataset `raw_squarespace`:

| Table | Content | Kind |
| --- | --- | --- |
| `orders` | Orders in [every payment state](#how-it-reads), with nested `line_items`, `discount_lines`, `shipping_lines`, `fulfillments`, `form_submission` and `internal_notes` | Windowed on `modified_on`, merged on `id` |
| `transactions` | What each order or donation came to, with nested `payments`, `refunds`, `processing_fees` and `sales_line_items` | Windowed on `modified_on`, merged on `id` |
| `products` | Physical, service, gift card and digital products, with nested `variants` and `images` | Snapshot: read in full and replaced |
| `inventory` | Stock of physical and service variants | Snapshot |
| `contacts` | Customers, subscribers and donors | Snapshot |
| `discounts` | Active, scheduled and expired discounts | Snapshot |
| `store_pages` | The store pages products are on | Snapshot |

Each table keeps only the columns declared in `squarespace.sales` and
`squarespace.snapshots`, named as dlt names nested fields
(`grand_total__value`). Money loads as exact decimals and times as UTC
timestamps. A payment's refunds and fees are tables of their own, each row
naming its `payment_id`.

Staging marks the following fields as restricted personal data (`pii: true`).

- Names, email addresses, street addresses and phone numbers on orders and
  contacts, including default shipping addresses
- Merchant notes and checkout form answers
- Discount and shipping titles, tracking numbers and tracking links

Product titles and variant options are `pii: false` in both the catalog and
order lines. City, state, postal code and country are also `pii: false`.
These marks do not restrict who can read the raw tables.

Not loaded:

- answers to a product's own form, which the Shopify sources leave out too;
- a contact's addresses other than the default one, which take a request for
  each contact;
- tax by jurisdiction, refunds of processing fees, and shipping and discount
  lines of transactions, whose totals are kept;
- product search settings, and image files: `products__images` holds each
  image's public address.

Staging names a table or column as Shopify's staging does where it means the
same, such as `order_email`, `financial_status` and `total_price_amount`.
Values stay Squarespace's: a `financial_status` here is `REFUNDED`, never
`PARTIALLY_REFUNDED`. Contacts are staged as `customers` and `addresses`, and
product images as `product_media`. Its `source_url` is the original, often
several megabytes, so show `preview_image_url`, 100 pixels wide, in a table.

## How it reads

`source.SQUARESPACE` is the source: the manifest above and one dlt
`rest_api` config. Any caller loads it with
`kit.windowed.load(SQUARESPACE, env, (start, end), tables)`; it imports no
orchestrator and keeps no cursor.

- **Every payment state is asked for, in two lists.** Without a filter
  Squarespace lists only orders not charged, authorized, paid or refunded, so
  a pending or failed payment would be missing. Filter on staging's
  `financial_status` downstream. A live site refused the second page of any
  list that asked for `REFUND_PENDING`, `REFUND_FAILED` or `PARTIALLY_PAID`.
  So those are asked for on their own, and a range of time with more of them
  than one page holds is asked for again in halves.
- **The window starts a second early.** Squarespace documents its bounds only
  as "after" and "before". Merge makes the overlap harmless.
- **Pages follow `pagination.nextPageCursor`.** Contacts have a cursor but no
  `nextPageUrl`. A page that says more follow but has no cursor fails the load.
  Discounts page by offset, oldest first.
- **Every product is accounted for.** Squarespace pages products by offset, and
  products that a bulk edit changed at one instant come in another order on each
  request, so pages repeat some and skip others. When a read has repeats, the
  source asks for that instant alone, then for the whole list again, until it has
  as many different products as Squarespace listed. After ten rounds the load
  fails and keeps the last snapshot.
- **The rate limit is 300 requests a minute**, then a minute of 429 answers.
  Lists are read one after another, and retries wait 75 seconds in all.

## How it runs

In this repository, the reference Dagster consumer (`kit.partitioned`) runs it:

- `raw/squarespace/orders` and `raw/squarespace/transactions` are
  daily-partitioned in the client's reporting time zone, from `history_start`
  through today. Today's partition reads up to the moment its run starts.
- The snapshots are unpartitioned; every run that includes them reads them in
  full.
- `squarespace_load` is startable by hand for any tables and days.
- A `schedule` block adds `squarespace_refresh_schedule`, stopped at first. At
  `hourly` it reads orders and transactions, and
  `squarespace_daily_audit_schedule` rereads yesterday and today and reads
  every snapshot once a day. At `daily` or `weekly` the refresh reads it all.
- A first load is a Dagster backfill of the days you want. An order lands on
  the day it last changed, not the day it was placed. It runs 90 days per run
  (`days_per_run`), since Squarespace answers in seconds and most of a short
  run is starting and saving.
- Squarespace's API may hold no transactions for a shop's oldest orders: one
  shop's began in June 2020. The orders still carry their own totals.

Another orchestrator can call the same `load` with its own windows.

## Settings

In `client.yaml`, under `sources.squarespace`:

- `history_start`: the first day of orders and transactions, `YYYY-MM-DD`, in
  the reporting time zone.
- `schedule.refresh`: optional; `hourly`, `daily` or `weekly`.
- `schedule.audits.daily.at`: optional quoted `"HH:MM"` time of day for
  `squarespace_daily_audit_schedule` when `schedule.refresh` is `hourly`.

`squarespace.json` in `ANALYTICS_SOURCE_SECRETS_ROOT` holds `api_key`
([credentials](../credentials/squarespace.md)). Local runs load
`<state root>/squarespace/local/squarespace.duckdb`.

## Known limits

- One Squarespace site for each client.
- Squarespace's API does not report a deleted order, so its row stays.
- `transactions` has only refunds issued through Squarespace, not those
  issued in the payment gateway.
- `REFUNDED` covers partly refunded orders too: compare the refunded amount
  with the total.
- An order's `total_discounts_amount` includes discounts on shipping. A
  transaction's net sales leave only product discounts out, so they can be more
  than the subtotal less the order's discounts.
- Donations are in `transactions`, with no order, and not in `orders`.
- Test orders are loaded; staging marks them `is_test`.
- Inventory has no history: each read replaces the last.
- Squarespace does not say which items a shipment held, or whether a
  transaction's sales item has its order line's identity.

## Check a first load

Load one day into a local warehouse, then check against the site's admin:

1. The day's orders, and one order's total, tax, shipping and discounts.
2. An order with a partial refund, in `orders` and in
   `transactions__refunds`.
3. The number of products, contacts and discounts.
4. An order changed exactly at midnight is not lost between two days.
