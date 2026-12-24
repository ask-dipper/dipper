// What dbt.snapshot.draft takes (concept/data-stack.md#snapshots): one of the client's dbt
// snapshots, which keeps each version of a record in the table it watches. It is YAML only: the
// table, read with ref() or source(), its key, and the columns dbt's check strategy compares.
import Type, { type Static } from "typebox";
import { draftBody } from "../drafts/schemas.ts";
import { MODEL_NAME } from "../model/names.ts";
import { ColumnName, ModelName } from "./draft.ts";

/** A snapshot's name, which is its table's name and its draft's. */
export const SnapshotName = Type.String({
  pattern: MODEL_NAME,
  maxLength: 60,
  description: "The snapshot's name, which is its table's name, such as dim_products_history.",
});

/** A dbt source's or table's name, as the project's YAML declares it. */
const SourcePart = Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$", maxLength: 120 });

const Watched = Type.Union(
  [
    Type.Object(
      { ref: ModelName },
      {
        additionalProperties: false,
        description:
          "A model, read with ref(): one of the project's own, or a cleaned table of Dipper Connectors' package, such as stg_shopify__products.",
      },
    ),
    Type.Object(
      { source: SourcePart, table: SourcePart },
      {
        additionalProperties: false,
        description: "A table the project declares as a dbt source, read with source().",
      },
    ),
  ],
  { description: "The table the snapshot watches." },
);
export type Watched = Static<typeof Watched>;

const Column = Type.Object(
  {
    name: ColumnName,
    description: Type.String({ minLength: 1, description: "What the column holds." }),
    pii: Type.Optional(
      Type.Boolean({
        description:
          "Whether the column holds personal data, such as a name or an email. Every column needs the decision, from here, the watched table's YAML, or the mark source.tables gives a cleaned table's column. A column that mark says is personal stays personal: leave pii out, or give true. True is allowed on any column.",
      }),
    ),
  },
  { additionalProperties: false },
);

/** A column as the snapshot's YAML describes it, with its pii decision made. */
export interface SnapshotColumn {
  readonly name: string;
  readonly description: string;
  readonly pii: boolean;
}

export const SnapshotDraft = Type.Object(
  {
    snapshot: SnapshotName,
    description: Type.String({
      minLength: 1,
      maxLength: 1000,
      description:
        "What the snapshot keeps, such as each version of a product's category and price.",
    }),
    watches: Watched,
    key: Type.String({
      pattern: "^[a-z_][a-z0-9_]*$",
      maxLength: 60,
      description:
        "The watched table's column that names one record, such as product_id. A published snapshot keeps its key.",
    }),
    checkCols: Type.Array(ColumnName, {
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
      description:
        "The columns to compare. A change in one of them closes the record's version and opens a new one. A published snapshot's can change.",
    }),
    columns: Type.Optional(
      Type.Array(Column, {
        maxItems: 300,
        description:
          "Columns of the watched table its YAML doesn't describe, or describes without a pii decision, each with its description and pii. The columns source.tables marks as personal in a cleaned table must all be here, each with its description. One by the name of a described column replaces it.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type SnapshotDraft = Static<typeof SnapshotDraft>;

export const SqlSnapshot = Type.Object(
  {
    snapshot: SnapshotName,
    description: Type.String(),
    file: Type.String(),
    base: Type.String(),
    checkCols: SnapshotDraft.properties.checkCols,
  },
  { additionalProperties: false },
);
export type SqlSnapshot = Static<typeof SqlSnapshot>;
export const StoredSnapshot = Type.Union([SnapshotDraft, SqlSnapshot]);
export type StoredSnapshot = Static<typeof StoredSnapshot>;
/** A draft as it is stored: the snapshot with who last changed it and when. */
export const SnapshotDraftBody = draftBody(StoredSnapshot);
export type SnapshotDraftBody = Static<typeof SnapshotDraftBody>;

/** The relation dbt's YAML names the watched table by, such as ref('dim_products'). */
export function relationOf(watched: Watched): string {
  return "ref" in watched
    ? `ref('${watched.ref}')`
    : `source('${watched.source}', '${watched.table}')`;
}
