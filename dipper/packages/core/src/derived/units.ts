// Follow units through a single table's projection, not through arbitrary SQL or renamed tables.
import Type from "typebox";
import { Value } from "typebox/value";
import { parseSql } from "../db/parse-sql.ts";
import type { LoadedTable } from "./tables.ts";

const Projection = Type.Object({
  statements: Type.Tuple([
    Type.Object({
      node: Type.Object({
        type: Type.Literal("SELECT_NODE"),
        cte_map: Type.Object({ map: Type.Tuple([]) }),
        from_table: Type.Object({
          type: Type.Literal("BASE_TABLE"),
          table_name: Type.String(),
          column_name_alias: Type.Tuple([]),
        }),
        select_list: Type.Array(Type.Object({ alias: Type.String() })),
      }),
    }),
  ]),
});
const Reference = Type.Object({
  class: Type.Literal("COLUMN_REF"),
  column_names: Type.Array(Type.String(), { minItems: 1, maxItems: 2 }),
});
const SameUnits = Type.Object({
  class: Type.Enum(["FUNCTION", "WINDOW"]),
  function_name: Type.Enum(["round", "abs", "min", "max", "sum", "avg"]),
  children: Type.Array(Type.Unknown()),
});

function source(expression: unknown): string | undefined {
  const input = Value.Check(SameUnits, expression) ? expression.children[0] : expression;
  return Value.Check(Reference, input) ? input.column_names.at(-1) : undefined;
}

/** Match both position and alias so expanded stars cannot shift a format onto another column. */
export async function projectedUnits(
  sql: string,
  tables: readonly LoadedTable[],
): Promise<ReadonlyMap<number, { alias: string; format: string }>> {
  const units = new Map<number, { alias: string; format: string }>();
  if (!tables.some((table) => table.columns.some(({ column }) => column.format !== undefined))) {
    return units;
  }
  const parsed = await parseSql(sql);
  if (!Value.Check(Projection, parsed)) {
    return units;
  }
  const { from_table, select_list } = parsed.statements[0].node;
  const table = tables.find(
    (item) => item.name.toLowerCase() === from_table.table_name.toLowerCase(),
  );
  select_list.forEach((expression, index) => {
    const name = source(expression)?.toLowerCase();
    const format = table?.columns.find(({ flat }) => flat.toLowerCase() === name)?.column.format;
    if (expression.alias && format !== undefined) {
      units.set(index, { alias: expression.alias, format });
    }
  });
  return units;
}
