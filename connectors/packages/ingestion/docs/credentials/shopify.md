# Shopify credentials

File: `shopify.json`, read by every Shopify source.

For an app made in Shopify's Dev Dashboard, which every new store needs:

```json
{"shop_domain": "example.myshopify.com", "client_id": "...", "client_secret": "..."}
```

For a custom app made in the Shopify admin before 2026:

```json
{"shop_domain": "example.myshopify.com", "access_token": "shpat_..."}
```

- `shop_domain` is the store's `myshopify.com` domain, not its custom domain.
  It is in Settings > Domains.
- Set `client_id` and `client_secret`, or `access_token` alone. A load refuses
  a file with both, or with half of the first pair.

## Getting the client ID and secret

Who: a store owner, or staff with permission to develop and install apps.

1. In Shopify's [Dev Dashboard](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard),
   open the organization that owns the store and create an app from the
   dashboard. The sign-in works only when the app and the store belong to the
   same organization. Paste the scopes below into Scopes, separated by commas,
   but leave out `read_all_orders`: the form for a new app refuses it with
   "Contains invalid scopes". Keep the default app URL and leave the redirect
   URLs empty.
2. For orders, create a second version of the app with the same scopes and
   `read_all_orders`, and release it. Shopify accepts the scope once the app
   exists.
3. If a source below needs protected customer data, turn it on: open the
   app's Settings > Access requests, find Protected customer data access and
   choose Manage. Select the customer data, including the name, email, phone
   and address fields, then choose Request access. Shopify grants it right
   away. Apps created since 10 December 2026
   [need this step](https://shopify.dev/changelog/posts/new-custom-apps-must-enable-access-to-protected-customer-data);
   on an older one the page may say Included by default.
4. Install the app on the store. If it was installed before the second
   version, approve the new scopes in the Shopify admin.
5. Copy the client ID and client secret from the app's Settings.

Each run signs in for an access token, which lasts 24 hours, and signs in
again before it expires. The token is never written to disk. After rotating
the secret, replace it in the file. After adding a scope, release a new
version and approve it in the Shopify admin; the next run has it.

## Using an older app's token

Shopify stopped letting stores create custom apps in the admin on 1 January
2026, but the ones made before then keep working. Open the app under Settings
> Apps, add any missing scopes, reinstall it, and copy its Admin API access
token (`shpat_...`). Shopify shows it once; rotate it if nobody saved it.

## Scopes

Grant only what the sources you run need. All are read scopes.

| Sources | Scopes |
| --- | --- |
| Orders | `read_orders`, `read_all_orders` (orders older than 60 days), `read_locations` (the retail location of POS orders), `read_merchant_managed_fulfillment_orders`, `read_third_party_fulfillment_orders`, plus protected customer data access |
| Customers | `read_customers`, plus protected customer data access |
| Products | `read_products`, `read_publications` |
| Inventory and inventory history | `read_inventory`, `read_inventory_shipments`, `read_inventory_transfers`, `read_locations`, `read_products` |
| Discounts | `read_discounts`, plus `read_markets` when a discount is limited to markets |
| Sessions, landing pages, sale costs, gift cards, store credit, subscriptions | `read_reports`, plus protected customer data access |

Orders always need `read_all_orders`, even on a new store. An app made in the
store's own organization
[has it without approval](https://shopify.dev/docs/api/usage/access-scopes),
from its second version on.
One made in a Partner organization must first request it under Settings >
Access requests.

A run first checks the scopes every shop needs. When the discounts source
finds a discount limited to markets, it checks for `read_markets` before
requesting market IDs. Without that grant the load fails and keeps the
stored rows. Grant the scope and repeat the load. Other shops need no change.
