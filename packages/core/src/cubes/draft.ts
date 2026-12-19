// What cube.draft takes (concept/metrics.md#adding-a-cube): a cube on one dbt mart, with the
// other marts it looks up, its dimensions, its metrics, and the groups that see it.
import Type, { type Static, type TArray, type TString, type TUnion } from "typebox";
import { MetricDraft } from "../metrics/draft.ts";
import { ICON_NAME } from "@dipper/contracts";
import { MODEL_NAME, SOURCE_NAME } from "../model/names.ts";
import { SEGMENT_FIELDS } from "../metrics/draft-fields.ts";
import { WarehouseInput } from "../model/warehouse-input.ts";
import { lookupsInput } from "../model/lookups.ts";

/** A cube's, member's, or mart's name. */
/** A column's name as SQL takes it with no quotes, so it is safe inside Cube's SQL. */
const COLUMN = "^[A-Za-z_][A-Za-z0-9_]*$";
/** A table's name with what comes before it, such as lake.marts.fct_orders. */
/** The name of something new in queries, which its author may leave out. */
const nameIn = (description: string) =>
  Type.Optional(Type.String({ pattern: MODEL_NAME, maxLength: 60, description }));
const Title = Type.String({ minLength: 1, maxLength: 80, description: "The name people see." });
const TABLE = "^[A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*)*$";

const Groups = (what: string): ReturnType<typeof Type.Array<ReturnType<typeof Type.String>>> =>
  Type.Array(Type.String({ minLength: 1 }), {
    minItems: 1,
    description: `Show the ${what} to these groups only, which must be among the cube's groups. Left out, every group of the cube that may read its column sees it. It can narrow who sees the ${what}, never widen it.`,
  });

const Dimension = Type.Object(
  {
    column: Type.Optional(
      Type.String({
        pattern: COLUMN,
        description:
          "The column the dimension reads: the mart's, as mart.get names it, or a lookup's, by its name in the cube. Give this or sql, not both.",
      }),
    ),
    sql: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2000,
        description:
          "One SQL expression over the mart's and its lookups' columns, for a dimension that is more than one column as it stands, such as a CASE over a status. It follows dimension.draft's rules, in the warehouse's SQL. Give this or column, not both, and give name with it.",
      }),
    ),
    name: nameIn(
      "The dimension's name in queries. Left out, it is the column's name. Needed with sql.",
    ),
    title: Title,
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
      Type.Literal(true, {
        description:
          "Set when the column holds customer details, such as a name or an email. A column dbt flags is flagged anyway.",
      }),
    ),
    aliases: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), { description: "Other words people use for it." }),
    ),
    groups: Type.Optional(Groups("dimension")),
  },
  { additionalProperties: false },
);
export type DimensionDraft = Static<typeof Dimension>;

/** A metric of the new cube: what metric.draft takes, without the cube it joins. */
const Metric = Type.Object(Type.Omit(MetricDraft, ["cube"]).properties, {
  additionalProperties: false,
});
export type CubeMetric = Static<typeof Metric>;

/** A segment of the new cube: what segment.draft takes, without the cube it joins. */
const Segment = Type.Object(
  {
    name: SEGMENT_FIELDS.place.name,
    title: SEGMENT_FIELDS.place.title,
    description: Type.String({
      minLength: 1,
      description: "Which rows the segment keeps, in the brand's words.",
    }),
    sql: Type.String({
      minLength: 1,
      maxLength: 2000,
      description:
        "One condition over the cube's columns, its lookups' among them, that a row must meet, such as order_value > 200. It follows segment.draft's rules.",
    }),
    ...SEGMENT_FIELDS.words,
    groups: Type.Optional(Groups("segment")),
  },
  { additionalProperties: false },
);

const JoinColumn = Type.String({ pattern: COLUMN });

/** How many rows of the joined cube each row meets: one, from many rows or from one. */
export const JoinRelationship = Type.Optional(
  Type.Union([Type.Literal("many_to_one"), Type.Literal("one_to_one")], {
    description:
      "many_to_one, the default, when many rows meet one row of the joined cube; one_to_one when each row meets at most one and no two rows meet the same one, which dbt must test as unique on this side too. Dipper adds no one_to_many join: join from the cube with many rows instead.",
  }),
);

/** A join from the new cube to a cube the model has, as cube.join.add takes it. */
const Join = Type.Object(
  {
    to: Type.String({
      pattern: MODEL_NAME,
      description:
        "The cube it joins, with one row for each of this cube's many, such as customers.",
    }),
    column: Type.Optional(
      Type.String({
        pattern: COLUMN,
        description:
          "The column of this cube's mart to join on. Defaults to the one dbt's relationships test names.",
      }),
    ),
    to_column: Type.Optional(
      Type.String({
        pattern: COLUMN,
        description:
          "The unique column of the joined cube's mart. Defaults to the one dbt's relationships test names.",
      }),
    ),
    columns: Type.Optional(
      Type.Array(
        Type.Object({ column: JoinColumn, to_column: JoinColumn }, { additionalProperties: false }),
        {
          minItems: 2,
          description:
            "Pairs of columns for a composite join, each pair of the same warehouse type. Use instead of column and to_column.",
        },
      ),
    ),
    relationship: JoinRelationship,
  },
  { additionalProperties: false },
);

export const CubeDraft = Type.Object(
  {
    warehouse: Type.Optional(WarehouseInput),
    mart: Type.String({
      pattern: MODEL_NAME,
      description:
        "For warehouse, the table name in lowercase. Otherwise the dbt mart the cube reads, as mart.list names it, such as fct_refunds.",
    }),
    name: nameIn(
      "The cube's name in queries, such as refunds for refunds.count. Left out, it is made from the title. It never changes once the cube is published.",
    ),
    title: Title,
    description: Type.String({
      minLength: 1,
      description: "What one row of the cube is, in the brand's words.",
    }),
    table: Type.Optional(
      tableInput(
        "The mart's table as Cube reads it, such as lake.marts.fct_refunds. Left out, Dipper names it the way the model's other cubes name theirs. Name it where no cube is on a mart yet, the cubes disagree, or dbt builds the mart in a schema of its own. Cube runs it before the cube is published.",
      ),
    ),
    lookups: Type.Optional(lookupsInput()),
    primary_key: Type.Optional(
      keyInput(
        "The column that is different on every row, or, where no one column is, the columns that are together, such as [day, market] for a mart with one row for each day and market: Dipper then joins them into the cube's key, and the mart needs no key of its own. Left out, it is the column dbt tests as unique and never empty. A key dbt doesn't test is counted by Cube before the cube is published.",
      ),
    ),
    date: Type.Optional(
      Type.String({
        pattern: COLUMN,
        description:
          "The time dimension the cube's metrics are counted by, by its name in the cube, such as refunded_at. It must be one of the dimensions, of type time. Without one, the metrics have no Home tiles.",
      }),
    ),
    sources: Type.Optional(
      Type.Array(Type.String({ pattern: SOURCE_NAME }), {
        minItems: 1,
        description:
          "The sources the mart is built from, such as shopify.orders, as the model's other cubes name theirs. Without them, the cube shows no freshness.",
      }),
    ),
    dimensions: Type.Array(Dimension, {
      maxItems: 60,
      description: "What the metrics can be split and filtered by. The primary key needs no entry.",
    }),
    metrics: Type.Array(Metric, {
      maxItems: 30,
      description:
        "The cube's metrics, each by the rules of metric.draft. A calculation of type number names this cube's other metrics in braces. Leave it empty for a cube of dimensions only, such as products or customers that other cubes join.",
    }),
    segments: Type.Optional(
      Type.Array(Segment, {
        maxItems: 30,
        description: "Filters saved under a name, each by the rules of segment.draft.",
      }),
    ),
    joins: Type.Optional(
      Type.Array(Join, {
        maxItems: 10,
        description:
          "Joins to cubes the model already has, many of this cube's rows to one of theirs, by the rules of cube.join.add. Cube counts a joined key dbt doesn't test, and runs a query across each join, before the cube is published.",
      }),
    ),
    icon: Type.Optional(
      Type.String({
        pattern: ICON_NAME,
        maxLength: 60,
        description:
          "A Lucide icon's name that says what the cube's rows are, such as shopping-cart for orders.",
      }),
    ),
    groups: Type.Array(Type.String({ minLength: 1 }), {
      minItems: 1,
      description:
        "The groups that see the cube. Nobody else does: name everyone for a cube with nothing sensitive in it.",
    }),
  },
  { additionalProperties: false },
);
export type CubeDraft = Static<typeof CubeDraft>;

/** A cube's key: one column of its mart, or the columns that are different together. */
export function keyInput(description: string): TUnion<[TString, TArray<TString>]> {
  return Type.Union(
    [
      Type.String({ pattern: COLUMN }),
      Type.Array(Type.String({ pattern: COLUMN }), { minItems: 1, maxItems: 6 }),
    ],
    { description },
  );
}

/** A mart's table as Cube reads it, with what comes before it, such as lake.marts.fct_orders. */
export function tableInput(description: string): TString {
  return Type.String({ pattern: TABLE, maxLength: 200, description });
}

/** A cube's stored draft: its definition, and who last changed it and when. */
export const CubeDraftBody = Type.Object({
  /** The cube's name in queries, such as refunds, which the draft is kept by. */
  name: Type.String(),
  definition: CubeDraft,
  by: Type.String({ description: "The email of whoever last changed the draft." }),
  at: Type.String({ description: "When they did, as an ISO time." }),
});
export type CubeDraftBody = Static<typeof CubeDraftBody>;
