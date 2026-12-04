// Made-up raw tables for stories and tests of the Data page's Raw tables layer: what two of
// Acme's loads wrote to the warehouse, as source.raw.look gives them.
import type { LoadList, RawTable } from "@dipper/core/browser";
import type { Api } from "../src/client/api.ts";
import { ACME_LOADS } from "./sample-health.ts";

/** Each load's dataset, as a Pipelines that names them would say. */
const DATASETS: Readonly<Record<string, string>> = {
  shopify_orders_dlt_load: "SHOPIFY_ORDERS_RAW",
  klaviyo_load: "KLAVIYO_RAW",
};

/** Acme's loads, the two above with the dataset each writes. */
export const RAW_LOADS: LoadList = {
  loads: ACME_LOADS.loads.map((load) => {
    const dataset = DATASETS[load.name];
    return dataset === undefined ? load : { ...load, dataset };
  }),
};

const ORDER_COLUMNS = {
  ID: "TEXT",
  NAME: "TEXT",
  CREATED_AT: "TIMESTAMP_TZ",
  SOURCE_NAME: "TEXT",
  CURRENCY_CODE: "TEXT",
  SUBTOTAL_PRICE: "NUMBER",
  TOTAL_DISCOUNTS: "NUMBER",
  EMAIL: "TEXT",
  // A made-up VARIANT column holding JSON, as a source loaded with `max_table_nesting=0` keeps one.
  NOTE_ATTRIBUTES: "VARIANT",
  _DLT_LOAD_ID: "TEXT",
};

/** Note attributes as a look reads them: a JSON list of name and value pairs, as text. */
const notes = (pairs: readonly (readonly [string, string])[]): string =>
  JSON.stringify(pairs.map(([name, value]) => ({ name, value })));

/** One order's attributes for each row, one long enough that its card scrolls. */
const NOTE_ATTRIBUTES = [
  notes([
    ["gift_message", "Happy birthday, Dana! Enjoy the new mugs."],
    ["delivery_window", "Weekday mornings"],
  ]),
  notes(
    Array.from({ length: 18 }, (_, index) => [
      `line_item_${String(index + 1)}_engraving`,
      "Initials in gold script, centered on the lid",
    ]),
  ),
  null,
  notes([
    ["pickup_location", "Market Street store"],
    ["pickup_contact", "Front desk"],
  ]),
  notes([
    ["referral_code", "SPRING-FRIENDS-2026"],
    ["wrap", "Recycled kraft paper"],
  ]),
];

const ORDER_ROWS = [
  [
    "12800482738548",
    "LB-298139",
    "2026-11-22 03:34:11.000 -0800",
    "web",
    "125.80",
    "22.20",
    "dana@example.com",
  ],
  [
    "12800427753844",
    "LB-298138",
    "2026-11-22 02:42:57.000 -0800",
    "web",
    "880.60",
    "155.40",
    "lee@example.com",
  ],
  ["12800470090100", "LB-298137", "2026-11-22 03:21:40.000 -0800", "web", "296.00", "0.00", null],
  [
    "12800468975988",
    "LB-298136",
    "2026-11-22 03:20:02.000 -0800",
    "pos",
    "133.20",
    "14.80",
    "sam@example.com",
  ],
  [
    "12800482574708",
    "LB-298135",
    "2026-11-22 03:33:25.000 -0800",
    "web",
    "377.40",
    "66.60",
    "ari@example.com",
  ],
].map(([id, name, created, source, subtotal, discounts, email], index) => ({
  ID: `gid://shopify/Order/${String(id)}`,
  NAME: name,
  CREATED_AT: created,
  SOURCE_NAME: source,
  CURRENCY_CODE: "USD",
  SUBTOTAL_PRICE: subtotal,
  TOTAL_DISCOUNTS: discounts,
  EMAIL: email,
  NOTE_ATTRIBUTES: NOTE_ATTRIBUTES[index] ?? null,
  _DLT_LOAD_ID: "1795318451.22",
}));

const TABLES: Readonly<Record<string, readonly RawTable[]>> = {
  shopify_orders_dlt_load: [
    { name: "ORDERS", columns: ORDER_COLUMNS, sample: ORDER_ROWS },
    {
      name: "ORDERS__LINE_ITEMS",
      columns: { ID: "TEXT", TITLE: "TEXT", QUANTITY: "NUMBER", _DLT_PARENT_ID: "TEXT" },
      sample: [],
    },
    {
      name: "ORDERS__TAGS",
      columns: { VALUE: "TEXT", _DLT_PARENT_ID: "TEXT" },
      sample: [
        { VALUE: "wholesale", _DLT_PARENT_ID: "kq1x" },
        { VALUE: "gift", _DLT_PARENT_ID: "p09d" },
      ],
    },
  ],
  // Klaviyo is switched on and hasn't loaded yet.
  klaviyo_load: [],
};

/** The layer's commands over the tables above: rows come only when one table is asked for. */
export const sampleRaw = (): Pick<Api, "listLoads" | "lookAtRaw"> => ({
  listLoads: async () => Promise.resolve(RAW_LOADS),
  lookAtRaw: async (load, table) => {
    const tables = TABLES[load] ?? [];
    return Promise.resolve(
      table === undefined
        ? tables.map((each) => ({ ...each, sample: [] }))
        : tables.filter(({ name }) => name === table),
    );
  },
});
