# PayPal POS

`analytics_ingestion.paypal_pos` is a windowed source
([ADR 0058](../../../../docs/adrs/0058-sources-are-orchestrator-agnostic.md))
of one merchant's in-person sales in PayPal POS, formerly Zettle. The code
location registers it when `client.yaml` lists `paypal_pos`.

It was built from PayPal POS's published API reference in December 2026 and
has not read a live account yet: [check its first load](#check-a-first-load).

## What it loads

Dataset `raw_paypal_pos`:

| Table | Content | Kind |
| --- | --- | --- |
| `purchases` | Sales and refunds, with nested `products`, `discounts` and `payments` | Windowed on `timestamp`, merged on `purchase_uuid1` |
| `transactions` | Money in and out of the account: payments, fees and payouts | Windowed on `timestamp`, merged on the transaction's payment, type and time |

Raw amounts are whole numbers of the currency's smallest unit, such as cents.
Staging turns them into whole currency units.

No personal details load. Card numbers, staff names and comments are dropped,
and a sale's place is rounded to about a kilometer, which still tells one
market from another.

## How it reads

- **Three years at most.** PayPal POS gives purchases up to three years old, so
  the oldest day it can still give moves forward each day. Load the history
  soon after connecting. An earlier `history_start` loads nothing for the days
  it no longer has.
- **Refunds are purchases of their own**, with negative amounts, so a sum over
  `purchases` is sales less refunds. PayPal POS marks the refunded purchase
  later, and a day already read would not show it, so that mark is not loaded.
  Find refunds by `refunded_purchase_id` in staging.
- **Fees are in `transactions`**, as `PAYMENT_FEE` with a negative amount.
  `originating_id` in staging is the payment's `payment_id`. A
  transaction's time is when it reached the account, which can be hours after
  the sale.
- Lists are read until a page comes back empty. PayPal POS doesn't publish its
  rate limit; retries wait 75 seconds in all.

## How it runs

As [Squarespace](squarespace.md#how-it-runs) does: daily partitions from
`history_start`, `paypal_pos_load` by hand, and with a `schedule` block
`paypal_pos_refresh_schedule`, up to `hourly`. A run takes up to 90 days.

## Settings

In `client.yaml`, under `sources.paypal_pos`: `history_start`, and optionally
`schedule`. `paypal_pos.json` holds `client_id` and `api_key`
([credentials](../credentials/paypal-pos.md)).

## Known limits

- One PayPal POS account for each client.
- The API reference describes tax as VAT only. How it shows US sales tax is
  not confirmed, so check `total_tax_amount` against a receipt.
- `transactions` don't name a currency. Staging takes the account's from its
  purchases.
- The product library and stock are not loaded. A sale's lines carry the name,
  variant and SKU at the time.

## Check a first load

Load one day with sales, then check against the reports at `my.zettle.com`:

1. The day's sales, and one receipt's total, tax, discount and items.
2. A refund, and the purchase it names.
3. The fee of one card payment.
