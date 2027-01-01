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
