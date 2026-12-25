# Squarespace

`analytics_ingestion.squarespace` is a windowed source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
of one Squarespace site's store. The code location registers it when
`client.yaml` lists `squarespace`.

It was built from Squarespace's published API reference and is proven by
offline tests. **It has not yet read a live site**: see
[before the first real run](#before-the-first-real-run).

## What it loads

Dataset `raw_squarespace`:

| Table | Content | Kind |
| --- | --- | --- |
| `orders` | Orders in every payment state, with nested `line_items`, `discount_lines`, `shipping_lines`, `fulfillments`, `form_submission` and `internal_notes` | Windowed on `modified_on`, merged on `id` |
| `transactions` | What each order or donation came to, with nested `payments`, `refunds`, `processing_fees` and `sales_line_items` | Windowed on `modified_on`, merged on `id` |
| `products` | Physical, service, gift card and digital products, with nested `variants` | Snapshot: read in full and replaced |
| `inventory` | Stock of physical and service variants | Snapshot |
| `contacts` | Customers, subscribers and donors | Snapshot |
| `discounts` | Active, scheduled and expired discounts | Snapshot |
| `store_pages` | The store pages products are on | Snapshot |

Each table keeps only the columns declared in `squarespace.sales` and
`squarespace.snapshots`, named as dlt names nested fields
(`grand_total__value`). Money loads as exact decimals and times as UTC
timestamps. A payment's refunds and fees are tables of their own, each row
naming its `payment_id`.

Personal data is loaded and marked as the Shopify sources do it. Restricted
personal data, `pii: true` in staging:

- names, email addresses, street addresses and phone numbers on orders, and on
  contacts with their default shipping address;
- the merchant's notes and checkout form answers, which are free text;
- product names and options on order lines, discount and shipping titles, and
  tracking numbers and links.

City, state, postal code and country are `pii: false`. The marks do not
restrict who can read the raw tables.

Not loaded:

- answers to a product's own form, which the Shopify sources leave out too;
- a contact's addresses other than the default one, which take a request for
  each contact;
- tax by jurisdiction, refunds of processing fees, and shipping and discount
  lines of transactions, whose totals are kept;
- product images and search settings.

Staging names a table or column as Shopify's staging does where it means the
same, such as `order_email`, `financial_status` and `total_price_amount`.
Values stay Squarespace's: a `financial_status` here is `REFUNDED`, never
`PARTIALLY_REFUNDED`. Contacts are staged as `customers` and `addresses`.

## How it reads

`source.SQUARESPACE` is the source: the manifest above and one dlt
`rest_api` config. Any caller loads it with
`kit.windowed.load(SQUARESPACE, env, (start, end), tables)`; it imports no
orchestrator and keeps no cursor.

- **Every payment state is asked for.** Without a filter Squarespace lists
  only orders not charged, authorized, paid or refunded, so a pending or
  failed payment would be missing. Filter on staging's
  `financial_status` downstream.
- **The window starts a second early.** Squarespace documents its bounds only
  as "after" and "before". Merge makes the overlap harmless.
- **Pages follow `pagination.nextPageUrl`.** It holds the cursor alone, which
  Squarespace requires. Discounts page by offset, oldest first.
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
  the day it last changed, not the day it was placed.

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
- Donations are in `transactions`, with no order, and not in `orders`.
- Test orders are loaded; staging marks them `is_test`.
- Inventory has no history: each read replaces the last.
- Squarespace does not say which items a shipment held, or whether a
  transaction's sales item has its order line's identity.

## Before the first real run

Load one day into a local warehouse, then check against the site's admin:

1. The day's orders, and one order's total, tax, shipping and discounts.
2. An order with a partial refund, in `orders` and in
   `transactions__refunds`.
3. The number of products, contacts and discounts.
4. An order changed exactly at midnight is not lost between two days.
