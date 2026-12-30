// The steps to a Shopify key, as Dipper Connectors publishes them, for the stories and tests of the page
// that leads through them.
import type { KeyForm } from "@dipper/core/browser";

export const SHOPIFY_FORM: KeyForm = {
  source: "shopify_customers",
  file: "shopify.json",
  sources: ["shopify_customers", "shopify_orders", "shopify_products"],
  hosts: ["the shop domain you enter"],
  fields: [
    {
      name: "shop_domain",
      label: "Store domain",
      description: "The store's myshopify.com domain, such as example.myshopify.com.",
      secret: false,
      kind: "text",
      required: true,
      pattern: "[a-z0-9][a-z0-9-]*\\.myshopify\\.com",
      rule: "<shop>.myshopify.com",
    },
    {
      name: "client_id",
      label: "Client ID",
      description:
        "The client ID of an app made in Shopify's Dev Dashboard and installed on the store, under the app's Settings.",
      secret: false,
      kind: "text",
      required: false,
    },
    {
      name: "client_secret",
      label: "Client secret",
      description:
        "The same app's client secret. Dipper Connectors uses it to renew the app's 24-hour access token.",
      secret: true,
      kind: "text",
      required: false,
    },
    {
      name: "access_token",
      label: "Admin API access token",
      description:
        "Only for a custom app made in the Shopify admin before 2026: its Admin API access token. Leave it out if you enter a client ID and secret.",
      secret: true,
      kind: "text",
      required: false,
      pattern: ".{20,}",
      rule: "an Admin API access token",
    },
  ],
  setup: {
    link: {
      label: "Open Shopify’s Dev Dashboard",
      url: "https://dev.shopify.com/dashboard",
    },
    choices: [
      {
        id: "orders",
        label: "Orders",
        about: "Sales, refunds and shipping",
        sources: ["shopify_orders"],
        copies: {
          app: [
            "read_orders",
            "read_locations",
            "read_merchant_managed_fulfillment_orders",
            "read_third_party_fulfillment_orders",
          ],
          version: [
            "read_orders",
            "read_all_orders",
            "read_locations",
            "read_merchant_managed_fulfillment_orders",
            "read_third_party_fulfillment_orders",
          ],
        },
      },
      {
        id: "products",
        label: "Products",
        about: "Your catalog, variants and prices",
        sources: ["shopify_products"],
        copies: {
          app: ["read_products", "read_publications"],
          version: ["read_products", "read_publications"],
        },
      },
      {
        id: "customers",
        label: "Customers",
        about: "Who buys from you, and their contact details",
        sources: ["shopify_customers"],
        copies: {
          app: ["read_customers"],
          version: ["read_customers"],
        },
      },
      {
        id: "inventory",
        label: "Inventory",
        about: "What’s in stock at each location",
        sources: ["shopify_inventory"],
        copies: {
          app: [
            "read_inventory",
            "read_inventory_shipments",
            "read_inventory_transfers",
            "read_locations",
            "read_products",
          ],
          version: [
            "read_inventory",
            "read_inventory_shipments",
            "read_inventory_transfers",
            "read_locations",
            "read_products",
          ],
        },
      },
      {
        id: "discounts",
        label: "Discounts",
        about: "Codes and automatic discounts",
        sources: ["shopify_discounts"],
        copies: {
          app: ["read_discounts", "read_markets"],
          version: ["read_discounts", "read_markets"],
        },
      },
      {
        id: "reports",
        label: "Store reports",
        about: "Sessions, landing pages, costs, past stock and gift cards",
        sources: [
          "shopify_sessions",
          "shopify_landing_pages",
          "shopify_costs",
          "shopify_inventory_history",
          "shopify_gift_cards",
        ],
        copies: {
          app: ["read_reports"],
          version: ["read_reports"],
        },
      },
    ],
    steps: [
      {
        id: "app",
        title: "Create the app",
        about: "",
        lines: [
          "Open the Dev Dashboard and check that it shows the organization that owns your store.",
          "Choose **Create app**, then **Start from Dev Dashboard**. Name it Dipper.",
          "Paste these permissions into **Scopes**. They only let Dipper read. {copy}",
          "Leave everything else as it is and choose **Create app**.",
        ],
        choices: [],
      },
      {
        id: "version",
        title: "Allow older orders",
        about:
          "Without this, Shopify shares only the last 60 days of orders. It doesn’t let a new app ask for more until the app exists, so this takes a second version.",
        lines: [
          "In your app, open **Versions** and create a new version.",
          "Replace what is in **Scopes** with this longer list. {copy}",
          "Choose **Release**.",
        ],
        choices: ["orders"],
      },
      {
        id: "customer",
        title: "Allow customer data",
        about:
          "Shopify asks for this because the data you chose can include people’s names and contact details. It’s approved right away.",
        lines: [
          "In your app, open **Settings**, then **Access requests**.",
          "Next to **Protected customer data access**, choose **Manage**.",
          "Select customer data, and the name, email, phone and address fields.",
          "Choose **Request access**. If it says **Included by default**, you’re already set.",
        ],
        choices: ["orders", "customers", "reports"],
      },
      {
        id: "install",
        title: "Install it on your store",
        about: "",
        lines: [
          "On your app’s page, choose **Install app**.",
          "Pick your store, check the permissions and approve them.",
          "If the app was already installed, approve its new permissions in your Shopify admin.",
        ],
        choices: [],
      },
    ],
    ways: [
      {
        label: "a client ID and secret",
        fields: ["shop_domain", "client_id", "client_secret"],
      },
      {
        label: "an access token from an app made before 2026",
        fields: ["shop_domain", "access_token"],
      },
    ],
    readings: [
      {
        field: "shop_domain",
        pattern: "admin\\.shopify\\.com/store/([a-z0-9][a-z0-9-]*)",
        value: "{}.myshopify.com",
      },
      {
        field: "shop_domain",
        pattern: "^(?:https?://)?([a-z0-9][a-z0-9-]*)\\.myshopify\\.com(?:/.*)?$",
        value: "{}.myshopify.com",
      },
      {
        field: "shop_domain",
        pattern: "^([a-z0-9][a-z0-9-]*)$",
        value: "{}.myshopify.com",
      },
    ],
    check: "shopify_connection_check",
  },
  key: {
    set: false,
  },
};
