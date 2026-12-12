import type { DbtColumn, ModelColumn } from "@dipper/core/browser";
import { expect, test } from "bun:test";
import { markedColumns } from "./draft-columns.ts";

const drafted = (name: string, more: Partial<DbtColumn> = {}): DbtColumn => ({
  name,
  description: `The ${name}.`,
  type: "varchar",
  pii: false,
  ...more,
});
const published = (name: string, more: Partial<ModelColumn> = {}): ModelColumn => ({
  name,
  description: `The ${name}.`,
  type: "varchar",
  unique: false,
  notNull: false,
  ...more,
});

test("marks each column new, changed, or removed against the published model", () => {
  const marked = markedColumns(
    [
      drafted("order_id", { unique: true }),
      drafted("net_revenue", { type: "numeric(18,2)" }),
      drafted("discount_code"),
    ],
    [published("order_id", { unique: true }), published("net_revenue"), published("is_test")],
  );
  expect(marked.map(({ column, mark }) => [column.name, mark])).toEqual([
    ["order_id", undefined],
    ["net_revenue", "changed"],
    ["discount_code", "new"],
    ["is_test", "removed"],
  ]);
});

test("a column flagged as personal data no longer is a change", () => {
  const [column] = markedColumns([drafted("email")], [published("email", { pii: true })]);
  expect(column?.mark).toBe("changed");
});

test("reads a draft's references as the columns table names them", () => {
  const [column] = markedColumns(
    [drafted("customer_id", { references: { model: "dim_customers", column: "customer_id" } })],
    [],
  );
  expect(column?.column.references).toEqual({ mart: "dim_customers", column: "customer_id" });
});
