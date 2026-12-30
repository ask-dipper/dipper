// Cube's query format and results, as schemas with no Node modules, so browser code can parse
// them too. cube.ts sends the queries.
import Type, { type Static, type TSchema } from "typebox";

/** A measure or dimension, named by its cube, such as orders.net_revenue. */
export const Member = Type.String({
  pattern: "^[A-Za-z_][A-Za-z0-9_]*[.][A-Za-z_][A-Za-z0-9_]*$",
});

/** The granularities every time dimension has. A model can add its own, such as week_sunday. */
export const STANDARD_GRANULARITIES = [
  "second",
  "minute",
  "hour",
  "day",
  "week",
  "month",
  "quarter",
  "year",
] as const;

/** Every granularity Dipper supports in queries: standard Cube ones plus custom weeks and minutes. */
export const GRANULARITIES = [
  ...STANDARD_GRANULARITIES,
  // Custom weeks in the Cube model, for clients whose weeks don't start on Monday.
  "week_tuesday",
  "week_wednesday",
  "week_thursday",
  "week_friday",
  "week_saturday",
  "week_sunday",
  // Custom buckets of minutes in the Cube model (concept/datasets.md#dates).
  "minute_5",
  "minute_10",
  "minute_15",
  "minute_30",
] as const;

const Granularity = Type.Enum(GRANULARITIES);

export const FilterOperator = Type.Enum([
  "equals",
  "notEquals",
  "contains",
  "notContains",
  "startsWith",
  "notStartsWith",
  "endsWith",
  "notEndsWith",
  "gt",
  "gte",
  "lt",
  "lte",
  "set",
  "notSet",
  "inDateRange",
  "notInDateRange",
  "beforeDate",
  "beforeOrOnDate",
  "afterDate",
  "afterOrOnDate",
]);

const MemberFilter = Type.Object(
  {
    member: Member,
    operator: FilterOperator,
    values: Type.Optional(Type.Array(Type.String())),
  },
  { additionalProperties: false },
);

/**
 * A filter, or and/or over the filters a level down. The nesting stops at a fixed depth rather
 * than recursing, since some AI model providers refuse recursive tool schemas.
 */
function logical<L extends TSchema, T extends TSchema>(leaf: L, inner: T) {
  return Type.Union([
    leaf,
    Type.Object(
      { or: Type.Array(inner, { minItems: 1 }) },
      { additionalProperties: false, description: "Rows that match any of the filters." },
    ),
    Type.Object(
      { and: Type.Array(inner, { minItems: 1 }) },
      { additionalProperties: false, description: "Rows that match every filter." },
    ),
  ]);
}
type Logical<L extends TSchema, T extends TSchema> = ReturnType<typeof logical<L, T>>;

/** Builds a bounded filter schema around a particular kind of member filter. */
export function filterTree<T extends TSchema>(leaf: T): Logical<T, Logical<T, Logical<T, T>>> {
  return logical(leaf, logical(leaf, logical(leaf, leaf)));
}

export const Filter = filterTree(MemberFilter);
export type Filter = Static<typeof Filter>;

const NESTED = "Filters of this same shape: a member filter, or, or and. They nest three deep.";

/**
 * A filter as the in-app agent's query tool declares it: one level, with a line saying the levels
 * under it have the same shape. Filter spells every level out, which is most of the tool's schema.
 */
const ShownFilter = Type.Union([
  MemberFilter,
  Type.Object(
    { or: Type.Array(Type.Object({}), { minItems: 1, description: NESTED }) },
    { additionalProperties: false, description: "Rows that match any of the filters." },
  ),
  Type.Object(
    { and: Type.Array(Type.Object({}), { minItems: 1, description: NESTED }) },
    { additionalProperties: false, description: "Rows that match every filter." },
  ),
]);

const DateRange = Type.Union([
  Type.String({ description: "Such as 'last 7 days' or 'this month'." }),
  Type.Tuple([Type.String(), Type.String()], { description: "[from, to] dates." }),
]);
export type DateRange = Static<typeof DateRange>;

const timeDimension = {
  dimension: Member,
  granularity: Type.Optional(Granularity),
  dateRange: Type.Optional(DateRange),
};

/** Such as orders.ordered_at.month: a time dimension at one of the query's granularities. */
const Sortable = Type.String({
  pattern: "^[A-Za-z_][A-Za-z0-9_]*[.][A-Za-z_][A-Za-z0-9_]*([.][A-Za-z_][A-Za-z0-9_]*)?$",
  description:
    "A member, or a time dimension with a granularity, such as orders.ordered_at.month, when the query groups it by more than one.",
});

const cubeQuery = {
  measures: Type.Optional(Type.Array(Member)),
  dimensions: Type.Optional(Type.Array(Member)),
  segments: Type.Optional(
    Type.Array(Member, { description: "Filters saved in the Cube model by name." }),
  ),
  timeDimensions: Type.Optional(
    Type.Array(Type.Object(timeDimension, { additionalProperties: false })),
  ),
  filters: Type.Optional(
    Type.Array(Filter, { description: "Rows that match every filter in the list." }),
  ),
  order: Type.Optional(
    Type.Array(Type.Tuple([Sortable, Type.Union([Type.Literal("asc"), Type.Literal("desc")])])),
  ),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50_000 })),
};

/** The part of Cube's query format Dipper accepts. Cube itself checks the member names. */
export const CubeQuery = Type.Object(cubeQuery, { additionalProperties: false });
export type CubeQuery = Static<typeof CubeQuery>;

/** A query Cube runs: the shared format, or one with a row for each of the table's rows. */
export type LoadQuery = CubeQuery & { readonly ungrouped?: boolean };

/** What query.run takes: the shared format and the parts only it handles (concept/datasets.md#queries). */
export const QueryInput = Type.Object(
  {
    ...cubeQuery,
    timeDimensions: Type.Optional(
      Type.Array(
        Type.Object(
          {
            ...timeDimension,
            compareDateRange: Type.Optional(
              Type.Array(DateRange, {
                minItems: 2,
                maxItems: 6,
                description:
                  "Runs the query once per range instead of dateRange, such as ['this month', 'last month']. Each row says its range in the compareDateRange column.",
              }),
            ),
          },
          { additionalProperties: false },
        ),
      ),
    ),
    ungrouped: Type.Optional(
      Type.Boolean({
        description:
          "One row for each row of the cube's table, such as each order, instead of totals. Measures are per row, and rows a measure's own filter leaves out, such as cancelled orders, are still there with no value for it.",
      }),
    ),
    total: Type.Optional(
      Type.Boolean({ description: "Also say how many rows the query has, whatever its limit." }),
    ),
    sql: Type.Optional(
      Type.String({
        minLength: 1,
        description:
          "One DuckDB SELECT over the query's rows, as the table result, with dots in member names as underscores, such as SELECT sales_channel, ROUND(sales_net_revenue) AS sales_net_revenue FROM result. For rounding, ranks, running totals, and math across metrics. A column keeping its name keeps its title and format.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type QueryInput = Static<typeof QueryInput>;

/** QueryInput as the in-app agent's query tool declares it, with its filters one level deep. */
export const QueryToolInput = Type.Object(
  {
    ...QueryInput.properties,
    filters: Type.Optional(
      Type.Array(ShownFilter, { description: "Rows that match every filter in the list." }),
    ),
  },
  { additionalProperties: false },
);

/** Which way a measure is better, as its model meta says it. */
export const BETTER = ["higher", "lower"] as const;
export const Better = Type.Enum(BETTER);
export type Better = Static<typeof Better>;

export const ColumnType = Type.Enum(["number", "string", "time", "boolean", "geo"]);

export const Cell = Type.Union([Type.String(), Type.Number(), Type.Boolean(), Type.Null()]);

export const QueryResult = Type.Object({
  columns: Type.Array(
    Type.Object({
      name: Type.String(),
      title: Type.String(),
      /** The title without the cube's name, such as Net Revenue. */
      shortTitle: Type.Optional(Type.String()),
      type: ColumnType,
      /** The model's number format, such as currency or percent. */
      format: Type.Optional(Type.String()),
      /** A measure's aggregation in the model, such as count, sum, or avg. */
      aggType: Type.Optional(Type.String()),
      /** Which way a measure is better, from its model meta, so a change reads as good or bad. */
      better: Type.Optional(Better),
      /** A measure the model stores as a negative amount, such as discounts, from its model meta. */
      negative: Type.Optional(Type.Literal(true)),
    }),
  ),
  /** One object per row, keyed by column name. Number columns hold numbers. */
  rows: Type.Array(Type.Record(Type.String(), Cell)),
  total: Type.Optional(
    Type.Number({ description: "How many rows the query has in all, when it asked with total." }),
  ),
  truncated: Type.Boolean({
    description: "True when there are more than 10,000 rows and only the first 10,000 are here.",
  }),
});
export type QueryResult = Static<typeof QueryResult>;
export type Column = QueryResult["columns"][number];

/** The most rows query.run and dataset.run return, unless the query's own limit is lower. */
export const ROW_LIMIT = 10_000;

/**
 * The most rows SQL reads from one query or dataset (concept/datasets.md#row-limits). What the
 * SQL returns still stops at ROW_LIMIT.
 */
export const SQL_ROW_LIMIT = 1_000_000;

/**
 * The longest a download (export.dataset) may page through Cube before it fails. The page waits
 * a little longer than this for it, so the person sees the failure instead of its own timeout.
 */
export const DOWNLOAD_TIME_LIMIT_MS = 5 * 60_000;

/** The same for a download the person accepted past the usual limits. */
export const DOWNLOAD_ACCEPTED_MS = 60 * 60_000;
