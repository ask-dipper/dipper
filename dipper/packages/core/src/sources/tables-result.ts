// The cleaned source tables and their columns, as source.tables returns them.
import Type, { type Static } from "typebox";

const Column = Type.Object({
  name: Type.String(),
  type: Type.String({ description: "The column's type, as Dipper Connectors publishes it." }),
  pii: Type.Optional(
    Type.Boolean({
      description:
        "Whether the column holds personal data, as Dipper Connectors reviewed it. Left out where the toolkit is too old to say, which doesn't mean it holds none.",
    }),
  ),
});

export const SourceTable = Type.Object({
  name: Type.String({ description: "The table's name, which a dbt model reads it by." }),
  dbtRef: Type.String({ description: "The dbt ref() a model uses to read this cleaned table." }),
  columnCount: Type.Integer({ description: "How many columns the table has." }),
  columns: Type.Optional(
    Type.Array(Column, {
      description:
        "With source: every column. With search alone: only the columns whose name holds the word. Left out with neither.",
    }),
  ),
});

export const CleanedTables = Type.Object({
  schema: Type.String({
    description:
      "The schema the tables are built in, with the client's dbt namespace where <DBT_NAMESPACE> stands.",
  }),
  sources: Type.Array(
    Type.Object({
      source: Type.String({ description: "The source's name, as source.list gives it." }),
      added: Type.Boolean({
        description:
          "Whether client.yaml turns the source on. False: nothing loads these tables yet.",
      }),
      tables: Type.Array(SourceTable),
    }),
  ),
});
export type CleanedTables = Static<typeof CleanedTables>;
