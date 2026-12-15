// What dimension.draft takes (concept/metrics.md#changing-the-model), and the Cube dimension it
// becomes. A dimension is what metrics are split and filtered by. One added from Dipper reads one
// column of the dbt mart its cube is on.
import Type, { type Static } from "typebox";
import { MODEL_NAME } from "../model/names.ts";

/** A cube's or a dimension's name in the model. */
/** A column's name as SQL takes it with no quotes, so it is safe inside Cube's SQL. */
const COLUMN = "^[A-Za-z_][A-Za-z0-9_]*$";

export const DimensionDraft = Type.Object(
  {
    cube: Type.String({
      pattern: MODEL_NAME,
      description: "The cube the dimension joins, such as orders. It must exist already.",
    }),
    column: Type.Optional(
      Type.String({
        pattern: COLUMN,
        description:
          "The column of the cube's dbt mart the dimension reads, as mart.get names it. The dbt project's YAML must describe it. Give this or sql, not both.",
      }),
    ),
    sql: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2000,
        description:
          "One SQL expression over the mart's columns, for a dimension that is more than one column as it stands, such as a CASE over a status or two columns joined. A date or a timestamp column needs none: name it as column with type time, and Dipper reads a date on its own day in the client's time zone. It may name other dimensions in braces, such as {status} or {customers.region}, never a metric. It holds no subquery, window function, other table's column, or comment, and the dbt project's YAML must describe every column it names. Cube pastes it into its queries as written, in the warehouse's SQL. Give this or column, not both, and give name with it.",
      }),
    ),
    name: Type.Optional(
      Type.String({
        pattern: MODEL_NAME,
        maxLength: 60,
        description:
          "The dimension's name in queries, such as channel for orders.channel. Left out, it is the column's name. It never changes once the dimension is published.",
      }),
    ),
    title: Type.String({ minLength: 1, maxLength: 80, description: "The name people see." }),
    description: Type.Optional(
      Type.String({
        minLength: 1,
        description: "What it means, in the brand's words. Left out, it is dbt's description.",
      }),
    ),
    type: Type.Enum(["string", "number", "boolean", "time"], {
      description: "What the column or the sql gives. A date or a timestamp is time.",
    }),
    pii: Type.Optional(
      Type.Boolean({
        description:
          "True when the column holds customer details, such as a name or an email. A column dbt or another member flags is flagged anyway. False takes the flag off a dimension the cube already has, which shows it to everyone who sees the dimension, not only people with the pii scope: only when the person asks for that. Left out, a flag stays as it is.",
      }),
    ),
    aliases: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        description: "Other words people use for it.",
      }),
    ),
    unlisted: Type.Optional(
      Type.Boolean({
        description:
          "Hide by default from discover, the dimensions a metric is split by, and split pickers. Apps and queries can still read it. Left out, a dimension that was unlisted is listed again.",
      }),
    ),
    groups: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        minItems: 1,
        description:
          "Show the dimension to these groups only. Left out, every group that may read its column sees it. It can narrow who sees the dimension, never widen it.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type DimensionDraft = Static<typeof DimensionDraft>;

/** The dimension's name in its cube: the one given, or its column's. */
export const shortName = (draft: Pick<DimensionDraft, "name" | "column">): string =>
  draft.name ?? draft.column?.toLowerCase() ?? "";

/** The name a dimension's draft is kept by, such as orders.channel. */
export const fullName = (draft: DimensionDraft): string => `${draft.cube}.${shortName(draft)}`;

/** A dimension's stored draft: its definition, and who last changed it and when. */
export const DimensionDraftBody = Type.Object({
  name: Type.String({
    description:
      "The dimension's name in queries, such as orders.channel, which the draft is kept by.",
  }),
  definition: DimensionDraft,
  by: Type.String({ description: "The email of whoever last changed the draft." }),
  at: Type.String({ description: "When they did, as an ISO time." }),
});
export type DimensionDraftBody = Static<typeof DimensionDraftBody>;

export const KeptDimensionDraft = Type.Object({
  ...DimensionDraftBody.properties,
  version: Type.Integer(),
});
export type KeptDimensionDraft = Static<typeof KeptDimensionDraft>;
