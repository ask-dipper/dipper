// What a preview tells of a seed's table and of a change to it (concept/data-stack.md#seeds).
import Type, { type Static } from "typebox";

/** A table without its every row: its header, its first rows, and how many rows and columns. */
export const TableSummary = Type.Object({
  header: Type.Array(Type.String(), { description: "The names in its header row." }),
  firstRows: Type.Array(Type.Array(Type.String()), { description: "Its first ten rows." }),
  rows: Type.Integer({ description: "How many rows it has, besides the header." }),
  columns: Type.Integer({ description: "How many columns it has." }),
});
export type TableSummary = Static<typeof TableSummary>;

/** A column whose type changes, from what the published seed's YAML says to the draft's. */
const Retyped = Type.Object({
  name: Type.String(),
  before: Type.Optional(Type.String()),
  after: Type.String(),
});

/** A column whose pii decision changes, from what the published seed's YAML says to the draft's. */
const Reflagged = Type.Object({
  name: Type.String(),
  before: Type.Optional(Type.Boolean()),
  after: Type.Boolean(),
});

export const SeedChange = Type.Object(
  {
    rows: Type.Object({
      added: Type.Integer(),
      removed: Type.Integer(),
      changed: Type.Integer({
        description: "Rows whose key stays but whose other values change. 0 without a key.",
      }),
      byKey: Type.Boolean({
        description:
          "True when rows were matched by the draft's key. Otherwise they were compared whole, so a changed row counts as one removed and one added.",
      }),
    }),
    columns: Type.Object({
      added: Type.Array(Type.String()),
      removed: Type.Array(Type.String()),
      retyped: Type.Array(Retyped, {
        description: "Columns whose warehouse type changes.",
      }),
      pii: Type.Array(Reflagged, {
        description: "Columns whose pii decision changes. Name each to the person.",
      }),
    }),
  },
  { description: "What publishing changes in the published seed. Unset for a new seed." },
);
export type SeedChange = Static<typeof SeedChange>;
