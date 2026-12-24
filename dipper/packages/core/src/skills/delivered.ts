// A setup skill's files are the only record we need. A brand can change the SQL, and switching
// off the skill must never make the models it already delivered disappear.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { ifMissing } from "../repo/files.ts";
import { BUILT_IN_NAMES } from "./built-in.ts";
import { referenceOf, renderCubes, renderDbt, stagedTables, type Reference } from "./reference.ts";

export interface Subject {
  readonly id: string;
  readonly title: string;
  readonly paths: readonly string[];
  readonly reference?: Reference;
  readonly installed: boolean;
  readonly inputs: readonly string[];
}

async function installed(repoDir: string, models: readonly string[]): Promise<boolean> {
  const present = await Promise.all(
    models.map(async (path) => stat(join(repoDir, path)).then((f) => f.isFile(), ifMissing(false))),
  );
  return models.length > 0 && present.every(Boolean);
}

async function subject(repoDir: string, ref: Reference): Promise<Subject> {
  const dbt = renderDbt(ref, { staging: "ref", sql: "duckdb" });
  const models = dbt.filter((f) => f.path.endsWith(".sql")).map((f) => f.path);
  return {
    id: `model:${ref.name}`,
    title: ref.name.charAt(0).toUpperCase() + ref.name.slice(1).replaceAll("-", " "),
    paths: [...dbt, ...renderCubes(ref, "marts")].map((file) => file.path),
    reference: ref,
    inputs: stagedTables(ref),
    installed: await installed(repoDir, models),
  };
}

/** Only the shipped reference files are immutable. Reconfirm the client's files on every use. */
let bundled: Promise<(Reference | undefined)[]> | undefined;
export async function subjects(repoDir: string): Promise<Subject[]> {
  bundled ??= Promise.all(BUILT_IN_NAMES.map(referenceOf));
  const active = await Promise.all(
    (await bundled).flatMap((ref) => (ref === undefined ? [] : [subject(repoDir, ref)])),
  );
  // The retired plugin cannot supply templates. Existing installs still own their
  // notes and block source removal, even when the client rewrites all the SQL.
  const folder = "transform/models/marts/shopify_sales";
  const models = ["dim_customers", "dim_products", "fct_orders", "fct_sales"].map(
    (name) => `${folder}/${name}.sql`,
  );
  if (await installed(repoDir, models)) {
    const paths = [
      ...models,
      `${folder}/_shopify_sales__models.yml`,
      ...["customers", "orders", "products", "sales"].map((name) => `model/cubes/${name}.yml`),
    ];
    active.push({
      id: "model:shopify-sales",
      title: "Shopify sales",
      installed: true,
      paths,
      inputs: [
        "stg_shopify_costs__sale_costs",
        "stg_shopify_orders__agreement_sales",
        "stg_shopify_orders__agreements",
        "stg_shopify_orders__order_lines",
        "stg_shopify_orders__orders",
        "stg_shopify_products__products",
        "stg_shopify_products__variant_options",
        "stg_shopify_products__variants",
      ],
    });
  }
  return active;
}

export function usesInput(model: Subject, source: string, tables: readonly string[]): boolean {
  return model.inputs.some((t) => tables.includes(t) || t.startsWith(`stg_${source}__`));
}
