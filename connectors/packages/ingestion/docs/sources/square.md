# Square

`analytics_ingestion.square` is a windowed source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
of one Square seller's sales in every location. The code location registers it
when `client.yaml` lists `square`. Square and Squarespace are different
companies.

It was built from Square's published API reference in December 2026 and has not
read a live account yet: [check its first load](#check-a-first-load).

## What it loads

Dataset `raw_square`:

| Table | Content | Kind |
| --- | --- | --- |
| `orders` | Orders, with nested `line_items` and `return_line_items` | Windowed on `updated_at`, merged on `id` |
| `payments` | Payments, with nested `processing_fee` | Windowed on `updated_at`, merged on `id` |
| `refunds` | Refunds, with nested `processing_fee` | Windowed on `updated_at`, merged on `id` |
| `locations` | Places the seller sells from, active or not | Snapshot: read in full and replaced |
| `items` | Items listed now, with nested `variations` | Snapshot |

Raw amounts are whole numbers of the currency's smallest unit, such as cents.
Staging turns them into whole currency units.

No personal details load. Cards, emails, addresses, notes and ticket names are
dropped. An order keeps only the customer's Square identity.

## How it reads

- **Every location is asked for.** Square lists the main location's payments
  alone when none is named, and searches orders only in the locations it is given.
- **Old sales that change are found.** Square otherwise lists only payments and
  refunds made in the last year, so each request says to begin in 2009.
- **A return can be an order of its own.** Its `net_total_amount` is negative.
  Each of its lines names the order that sold it, when Square knows.
- **Pages follow `cursor`.** Square leaves an empty list out of its answer.
- **The API version is fixed** in `square.source`, so Square's changes arrive
  only when it is raised.

## How it runs

As [Squarespace](squarespace.md#how-it-runs) does: daily partitions from
`history_start`, `square_load` by hand, and with a `schedule` block
`square_refresh_schedule`, up to `hourly`. An order lands on the day it last
changed, not the day it was placed. A run takes up to 90 days.

## Settings

In `client.yaml`, under `sources.square`: `history_start`, and optionally
`schedule`. `square.json` holds `access_token`
([credentials](../credentials/square.md)).

## Known limits

- One Square account for each client.
- `orders` holds open, draft and canceled orders too. Filter on staging's
  `order_status`.
- An item deleted in Square leaves `items`, so join from order lines with a
  left join. The lines keep the item's name but not its SKU.
- Staff, customers, gift cards, stock and payouts are not loaded.

## Check a first load

Load one day with sales, then check against the Square Dashboard:

1. The day's orders in each location, and one order's total, tax, tip and discount.
2. A refund, the payment it names, and the returned item.
3. The fee of one card payment.
