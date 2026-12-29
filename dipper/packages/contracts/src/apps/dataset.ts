import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { FilterOperator, filterTree, Member } from "../cube/schema.ts";
import { DatasetDateRange } from "../dates/fixed.ts";
import { Grain } from "../dates/grain.ts";

// Datasets (concept/datasets.md): Cube datasets, and derived datasets over them.

const DatasetMemberFilter = Type.Object(
  {
    member: Member,
    operator: FilterOperator,
    values: Type.Optional(
      Type.Array(Type.Union([Type.String(), Type.Number(), Type.Boolean()]), {
        description: "Values, or inputs such as $channel and $range.start.",
      }),
    ),
  },
  strict,
);
export type DatasetMemberFilter = Static<typeof DatasetMemberFilter>;

export const DatasetFilter = filterTree(DatasetMemberFilter);
export type DatasetFilter = Static<typeof DatasetFilter>;

export const CubeDataset = Type.Object(
  {
    source: Type.Optional(Type.Literal("cube")),
    measures: Type.Optional(Type.Array(Member)),
    dimensions: Type.Optional(Type.Array(Member)),
    segmentInputs: Type.Optional(
      Type.Array(Type.String({ pattern: "^\\$[a-z][a-z0-9_]*$" }), {
        uniqueItems: true,
        description:
          "Optional segment selections such as $buyers. Each references a multiple select with segments: true from the dataset's own cube.",
      }),
    ),
    segments: Type.Optional(
      Type.Array(Member, {
        uniqueItems: true,
        description:
          "Filters saved in the Cube model by name, such as orders.returning_customers, kept beside filters. Each is of a cube the dataset's measures read or join. Prefer one that fits over repeating its filter.",
      }),
    ),
    timeDimension: Type.Optional(
      Type.Object(
        {
          dimension: Member,
          granularity: Type.Optional(Grain),
          dateRange: Type.Optional(DatasetDateRange),
        },
        strict,
      ),
    ),
    filters: Type.Optional(Type.Array(DatasetFilter)),
    order: Type.Optional(
      Type.Array(Type.Tuple([Member, Type.Union([Type.Literal("asc"), Type.Literal("desc")])])),
    ),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50_000 })),
    compare: Type.Optional(
      Type.Boolean({
        description:
          "Also fetches the period in the date input's compare. A chart or KPI shows the comparison only when its dataset has compare: true.",
      }),
    ),
  },
  {
    ...strict,
    description: "Query Cube measures, dimensions, segments, timeDimension, filters, and compare.",
  },
);
export type CubeDataset = Static<typeof CubeDataset>;
