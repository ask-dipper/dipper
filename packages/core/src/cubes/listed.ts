// What cube.list returns, as schemas with no Node modules, so browser code can parse it too
// (concept/interface.md#data-page).
import Type, { type Static } from "typebox";
import { StoredLookups } from "../model/lookups.ts";

/** The icon of a cube whose definition names none: a box. */
export const DEFAULT_CUBE_ICON = "box";

export const Calculation = Type.Object({
  aggregation: Type.String({
    description:
      "How Cube works it out over rows, as the model says it, such as sum, count, count_distinct, or number for a metric calculated from other metrics.",
  }),
  sql: Type.Optional(Type.String({ description: "What it adds up or works out, in SQL." })),
  filters: Type.Optional(
    Type.Array(Type.String(), { description: "The SQL conditions a row must meet to count." }),
  ),
  rollingWindow: Type.Optional(
    Type.String({ description: "The window it adds up over each date, such as trailing 7 day." }),
  ),
});
export type Calculation = Static<typeof Calculation>;

export const CubeColumn = Type.Object({
  name: Type.String({ description: "The name to use in a query, such as orders.sales_channel." }),
  kind: Type.Enum(["dimension", "metric"], {
    description:
      "dimension: a value each row has, such as a channel or a date. metric: a number Cube works out over rows, such as revenue.",
  }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(Type.String({ description: "What it means, from the Cube model." })),
  type: Type.String({ description: "Such as string, number, time, or boolean." }),
  calculation: Type.Optional(Calculation),
  splitsOnly: Type.Optional(
    Type.Array(Type.String(), {
      description:
        "On a multi-fact view, the metrics this dimension can split or filter when it cannot split every metric in the view.",
    }),
  ),
});
export type CubeColumn = Static<typeof CubeColumn>;

export const CubeSegment = Type.Object({
  name: Type.String({
    description: "The name to use in a query's segments, such as orders.returning_customers.",
  }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(
    Type.String({ description: "Which rows it keeps, from the Cube model." }),
  ),
});
export type CubeSegment = Static<typeof CubeSegment>;

export const CubeJoin = Type.Object({
  cube: Type.String({ description: "The cube it joins, such as products." }),
  relationship: Type.Enum(["one_to_one", "one_to_many", "many_to_one"], {
    description:
      "How many of the other cube's rows each of this cube's rows matches: many_to_one when many of this cube's rows match one of the other's.",
  }),
});
export type CubeJoin = Static<typeof CubeJoin>;

export const ListedCube = Type.Object({
  name: Type.String({ description: "The cube's name in queries, such as orders." }),
  title: Type.String({ description: "The name people see." }),
  description: Type.Optional(Type.String({ description: "What its rows are." })),
  icon: Type.String({
    description: `A Lucide icon's name, such as shopping-cart. ${DEFAULT_CUBE_ICON} when the definition names none.`,
  }),
  date: Type.Optional(
    Type.String({
      description: "The time dimension its metrics are counted by, such as orders.ordered_at.",
    }),
  ),
  columns: Type.Array(CubeColumn, {
    description: "The dimensions, then the metrics, the person's groups can query.",
  }),
  segments: Type.Array(CubeSegment, {
    description:
      "The filters saved in the cube under a name, which a query asks for by name, that the person's groups can use.",
  }),
  joins: Type.Array(CubeJoin, {
    description:
      "The cubes this one joins, so a query can read their columns with its own. Only joins to cubes the person's groups can query.",
  }),
  lookups: Type.Optional(StoredLookups),
  restrictedColumns: Type.Integer({
    description:
      "How many more columns only other groups can query, with the personal data only other groups can see. They aren't named.",
  }),
});
export type ListedCube = Static<typeof ListedCube>;

export const CubeSection = Type.Object(
  {
    title: Type.String({ minLength: 1, maxLength: 80 }),
    sort: Type.Union([Type.Literal("alphabetical"), Type.Literal("manual")]),
    cubes: Type.Array(Type.String(), { minItems: 1 }),
  },
  { additionalProperties: false },
);
export type CubeSection = Static<typeof CubeSection>;

export function sectionTitles(sections: readonly CubeSection[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const section of sections) {
    for (const name of section.cubes) {
      titles.set(name, section.title);
    }
  }
  return titles;
}

export const CubeOrganization = Type.Object(
  {
    version: Type.String({
      description: "The sectionVersion from cube.list, or initial when absent.",
    }),
    sections: Type.Array(CubeSection),
  },
  { additionalProperties: false },
);
export type CubeOrganization = Static<typeof CubeOrganization>;

export const CubeOrganizationEdit = Type.Object(
  {
    ...CubeOrganization.properties,
    sections: Type.Array(
      Type.Object(
        {
          ...CubeSection.properties,
          originalIndex: Type.Optional(
            Type.Integer({
              minimum: 0,
              description:
                "For an existing section, its zero-based position in the original cube.list sections, before reordering or renaming.",
            }),
          ),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type CubeOrganizationEdit = Static<typeof CubeOrganizationEdit>;

export const CubeList = Type.Object({
  sections: Type.Optional(Type.Array(CubeSection)),
  sectionVersion: Type.Optional(Type.String()),
  cubes: Type.Array(ListedCube),
  restrictedCubes: Type.Integer({
    description: "How many more cubes only other groups can query. They aren't named.",
  }),
});
export type CubeList = Static<typeof CubeList>;
