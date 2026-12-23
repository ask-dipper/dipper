import Type, { type Static } from "typebox";
import { MODEL_NAME } from "./names.ts";

const Column = Type.Object(
  {
    name: Type.String({ pattern: MODEL_NAME }),
    type: Type.String({ minLength: 1 }),
    pii: Type.Boolean({
      description: "Confirm whether this column contains personal details with the developer.",
    }),
    description: Type.Optional(Type.String({ minLength: 1 })),
  },
  { additionalProperties: false },
);
const Expression = Type.String({ minLength: 1, maxLength: 2000 });
const Columns = Type.Array(Column, {
  minItems: 1,
  maxItems: 200,
  description: "Reviewed columns only. Use lowercase names and types from warehouse.catalog.",
});
export const WarehouseInput = Type.Object(
  {
    columns: Columns,
    lookup_columns: Type.Optional(
      Type.Record(Type.String({ pattern: MODEL_NAME }), Columns, {
        additionalProperties: false,
        description:
          "Reviewed columns by lookup mart. Give each lookup its full table and include the join keys here.",
      }),
    ),
    expressions: Type.Optional(
      Type.Record(Type.String({ pattern: MODEL_NAME }), Expression, {
        additionalProperties: false,
        description:
          'Optional SQL by column name, transforming an existing column or defining a new computed column over reviewed source columns. Non-PII expressions cannot read PII columns. Example: {"full_name":"city || \', \' || state"}.',
      }),
    ),
    sql: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 10_000,
        description:
          "Optional read-only SELECT (CTEs, window functions, aggregations, joins) whose output columns match columns. Mutually exclusive with expressions and where.",
      }),
    ),
    where: Type.Optional(
      Type.String({
        ...Expression,
        description:
          "Optional SQL condition over the reviewed source columns, applied before transformations.",
      }),
    ),
  },
  {
    additionalProperties: false,
    description:
      "Developers: build directly on a table or view, without dbt. Give table, its lowercase final name as mart, and primary_key.",
  },
);
export type WarehouseInput = Static<typeof WarehouseInput>;
