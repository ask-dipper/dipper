// The Shopify sales plugin is retired, but the models it delivered are the client's. Their files
// are the only record we need: rewriting their SQL must not let someone remove a source they use.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { ifMissing } from "../repo/files.ts";

const FOLDER = "transform/models/marts/shopify_sales";
const MODELS = ["dim_customers", "dim_products", "fct_orders", "fct_sales"];

/** The cleaned tables the delivered models read. */
const INPUTS: readonly string[] = [
  "stg_shopify_costs__sale_costs",
  "stg_shopify_orders__agreement_sales",
  "stg_shopify_orders__agreements",
  "stg_shopify_orders__order_lines",
  "stg_shopify_orders__orders",
  "stg_shopify_products__products",
  "stg_shopify_products__variant_options",
  "stg_shopify_products__variants",
];

/** Whether the client's repo still has every model the Shopify sales plugin delivered. */
export async function hasShopifySales(repoDir: string): Promise<boolean> {
  const present = await Promise.all(
    MODELS.map(async (name) =>
      stat(join(repoDir, FOLDER, `${name}.sql`)).then((file) => file.isFile(), ifMissing(false)),
    ),
  );
  return present.every(Boolean);
}

/** Whether those models read the source, which builds these cleaned tables. */
export function shopifySalesReads(source: string, tables: readonly string[]): boolean {
  return INPUTS.some((input) => tables.includes(input) || input.startsWith(`stg_${source}__`));
}
