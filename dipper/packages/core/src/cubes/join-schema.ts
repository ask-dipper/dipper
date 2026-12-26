// What a join between cubes is asked with and tells (concept/metrics.md#joining-cubes).
import Type, { type Static, type TString } from "typebox";
import { COLUMN_NAME, MODEL_NAME } from "../model/names.ts";
import { JoinRelationship } from "./draft.ts";

export const CubeName = (description: string): TString =>
  Type.String({ pattern: MODEL_NAME, description });

const Column = (description: string) => Type.String({ pattern: COLUMN_NAME, description });

/** The source columns a US geography is matched from. */
const USLocation = Type.Object(
  {
    country: Type.Optional(
      Column("Country code column. Required for postal matching. US, USA or United States match."),
    ),
    latitude: Type.Optional(
      Column(
        "Reviewed private latitude column in decimal degrees. Supply with longitude instead of postal inputs.",
      ),
    ),
    longitude: Type.Optional(
      Column("Reviewed private longitude column in decimal degrees. No raw coordinate members."),
    ),
    zip: Type.Optional(
      Column(
        "Private source ZIP or postal code marked pii: true. Census areas only approximate postal ZIPs.",
      ),
    ),
    city: Type.Optional(Column("City column. Supply together with state.")),
    state: Type.Optional(
      Column(
        "State name, two-letter abbreviation or state FIPS. Match it alone to geo_states or pair with city.",
      ),
    ),
    county_fips: Type.Optional(
      Column("Five-digit US county FIPS text. Can resolve state, county or metro."),
    ),
  },
  {
    additionalProperties: false,
    description:
      "For a US geography instead of explicit columns: match a state, county FIPS, city and state, ZIP, both postal keys, or private coordinates. City geography needs city, state and country. Omit country for state or county codes only on US-only data.",
  },
);
export type USLocation = Static<typeof USLocation>;

/**
 * What cube.join.preview and cube.join.add take: the two cubes and the columns they join on. A
 * single pair can come from dbt. A composite join names every pair.
 */
export const JoinInput = Type.Object(
  {
    cube: CubeName("The cube with many rows for each row of the other, such as orders."),
    to: CubeName("The cube it joins, with one row for each, such as customers."),
    column: Type.Optional(
      Column(
        "The column of the cube to join on. Defaults to the one a dbt relationships test or a review with cube.review names.",
      ),
    ),
    to_column: Type.Optional(
      Column(
        "The unique column of the joined cube to join on. Defaults to the one dbt's relationships test names when both cubes read dbt marts.",
      ),
    ),
    columns: Type.Optional(
      Type.Array(
        Type.Object(
          {
            column: Column("A column in the cube."),
            to_column: Column("The matching column in the joined cube."),
          },
          { additionalProperties: false },
        ),
        {
          minItems: 2,
          description:
            "Pairs of columns for a composite join. All pairs must match, and the columns in each pair must have the same warehouse type. Use instead of column and to_column.",
        },
      ),
    ),
    us_location: Type.Optional(USLocation),
    relationship: JoinRelationship,
  },
  { additionalProperties: false },
);
export type JoinInput = Static<typeof JoinInput>;

/** What a join tells whoever asked for it. */
export const Joined = Type.Object({
  cube: Type.String(),
  to: Type.String(),
  file: Type.String({ description: "The cube file in the client repo that holds the join." }),
  sql: Type.String({
    description: "The join as Cube reads it, such as {CUBE}.customer_id = {customers}.customer_id.",
  }),
  warnings: Type.Array(Type.String(), {
    description:
      "What to tell the person that doesn't stop it, such as a dbt test that is missing.",
  }),
});
export type Joined = Static<typeof Joined>;

/** A join before it is made, with what tells the joined side's rows apart. */
export const JoinPreview = Type.Object({
  ...Joined.properties,
  suggested: Type.Optional(USLocation),
  coverageMeasure: Type.Optional(Type.String()),
  coverage: Type.Optional(Type.Array(Type.Object({ status: Type.String(), count: Type.Number() }))),
  key: Type.Object({
    column: Type.String({
      description: "The joined mart's key columns, separated by commas for a composite key.",
    }),
    tested: Type.Boolean({
      description:
        "Whether dbt tests the joined key for uniqueness. A composite key also needs a not_null test on each column.",
    }),
    rows: Type.Optional(Type.Number({ description: "The joined mart's rows, as Cube counts." })),
    values: Type.Optional(
      Type.Number({
        description:
          "Distinct nonempty keys. Fewer than rows means a key repeats or has an empty part.",
      }),
    ),
  }),
});
export type JoinPreview = Static<typeof JoinPreview>;
