import { expect, test } from "bun:test";
import { readSql } from "./sql.ts";

const WRITES = "writes to the warehouse by itself";
const reading = (expression: string) => readSql(`select 1 as n {{ ${expression} }}`);

test("A model can't call a macro that writes to the warehouse by itself.", () => {
  for (const call of [
    "dbt.function_execute_build_sql('drop table x', none, none)",
    "materialized_view_execute_build_sql('drop table x', none, none, [])",
    "dbt_utils.get_single_value('drop table x')",
    "drop_relation(ref('orders'))",
    "dbt.truncate_relation(source('shopify', 'orders'))",
    "analytics_toolkit.analytics_drop_model('x')",
    "validate_sql('analyze drop table x')",
  ]) {
    expect(JSON.stringify(reading(call))).toContain(WRITES);
  }
});

test("A model can call a macro that returns SQL text.", () => {
  for (const call of [
    "dbt_utils.generate_surrogate_key(['id'])",
    "dbt.date_trunc('day', 'created_at')",
    "net_of_tax('amount')",
    "local_date('created_at')",
    "load_day('created_at')",
  ]) {
    expect(reading(call)).toEqual({ reads: { refs: [], sources: [] } });
  }
});

test("Text given to a macro can't end the model's statement and start another.", () => {
  for (const call of [
    `dbt.any_value("1) as n); drop table live.orders; select (max(1")`,
    String.raw`dbt.any_value("1) as n)\x3b drop table live.orders")`,
    String.raw`dbt.any_value("1) as n)\73 drop table live.orders")`,
    `dbt_utils.get_column_values(ref('orders'), 'id', where="1; drop table live.orders")`,
    `config(unique_key="id; drop table live.orders")`,
  ]) {
    expect(JSON.stringify(reading(call))).toContain("no semicolon");
  }
  expect(reading(String.raw`matches('sku', '^\\d+$')`)).toEqual({
    reads: { refs: [], sources: [] },
  });
});
