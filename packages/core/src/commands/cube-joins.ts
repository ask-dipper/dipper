// cube.join.preview, cube.join.add, and cube.join.remove (concept/metrics.md#joining-cubes): a
// many-to-one or one-to-one join between columns of two cubes.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { JoinRelationship } from "../cubes/draft.ts";
import { addJoinTo, previewJoin, removeJoin } from "../cubes/join.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const CubeName = (description: string) =>
  Type.String({ pattern: "^[a-z][a-z0-9_]*$", description });

const Column = (description: string) =>
  Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$", description });

/** What cube.join.preview and cube.join.add take: the two cubes and the columns they join on. */
export const JoinInput = Type.Object(
  {
    cube: CubeName("The cube with many rows for each row of the other, such as orders."),
    to: CubeName("The cube it joins, with one row for each, such as customers."),
    column: Type.Optional(
      Column(
        "The column of the cube to join on. Defaults to the one dbt's relationships test names when both cubes read dbt marts.",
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
    us_location: Type.Optional(
      Type.Object(
        {
          country: Type.Optional(
            Column(
              "Country code column. Required for postal matching. US, USA or United States match.",
            ),
          ),
          latitude: Type.Optional(
            Column(
              "Reviewed private latitude column in decimal degrees. Supply with longitude instead of postal inputs.",
            ),
          ),
          longitude: Type.Optional(
            Column(
              "Reviewed private longitude column in decimal degrees. No raw coordinate members.",
            ),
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
      ),
    ),
    relationship: JoinRelationship,
  },
  { additionalProperties: false },
);

const Joined = {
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
};

const HOW =
  "Use column and to_column for a many-to-one join, or relationship one_to_one for unique keys on both sides. A dbt relationships test can supply a single pair. For composite keys give every pair in columns. Cube checks uniqueness unless dbt already does. For US geography, preview with just cube and to for a suggestion, or supply us_location using source columns or simple dimension names. Confirm the location and coverage, then pass explicit fields to add. Use geo_states for states, geo_counties for counties, geo_cities for Census places, geo for metros. For existing US-only codes join directly to state_code, county_code, city_code or metro_code respectively. Never join ZIPs as geographic codes. Missing built-in references install alongside the first join. ZIP and coordinate lookups share their source fields across levels.";

const preview: Command = defineCommand({
  name: "cube.join.preview",
  description: `Shows a join between two cubes as it would be and writes nothing: its SQL, the joined cube's key with its rows and distinct values where Cube counted them, and warnings. Cube runs a query across the join from a draft the live model never holds. ${HOW} ${ONLY} Show it to the person before cube.join.add.`,
  input: JoinInput,
  output: Type.Object({
    ...Joined,
    suggested: JoinInput.properties.us_location,
    coverageMeasure: Type.Optional(Type.String()),
    coverage: Type.Optional(
      Type.Array(Type.Object({ status: Type.String(), count: Type.Number() })),
    ),
    key: Type.Object({
      column: Type.String({
        description: "The joined mart's key columns, separated by commas for a composite key.",
      }),
      tested: Type.Boolean({
        description: "Whether dbt tests the single joined column for uniqueness.",
      }),
      rows: Type.Optional(Type.Number({ description: "The joined mart's rows, as Cube counts." })),
      values: Type.Optional(
        Type.Number({
          description:
            "Distinct nonempty keys. Fewer than rows means a key repeats or has an empty part.",
        }),
      ),
    }),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  run: async (input, context) => ({ result: await previewJoin(context, input) }),
});

const add: Command = defineCommand({
  name: "cube.join.add",
  description: `Joins one cube to another in the model, so a metric of the first can be split by the second's dimensions, and commits the change as the person. ${HOW} Cube must run a query across the join first; if it can't, or the joined key repeats, nothing is written. Refused when either cube already joins the other, or for a composite join on a cube with SQL of its own written by hand. Also refused for the calendar cube, which Dipper joins itself when cube.change sets the cube's date. ${ONLY} Run cube.join.preview first and show the person what it found.`,
  input: JoinInput,
  output: Type.Object(Joined),
  effects: "write",
  ...FOR_AUTHORS,
  run: async (input, context) => ({ result: await addJoinTo(context, input) }),
});

const remove: Command = defineCommand({
  name: "cube.join.remove",
  description: `Removes a cube's join to another cube from the model, whether Dipper added it or a person wrote it, and commits the change as the person. Only while nothing reads both sides together: it is refused, naming what does, when one query of an app, a hub, an alert, or a draft, or a metric's SQL, names members of cubes on each side of the join. Cube must run the cube without the join first; if it can't, nothing is removed. A join to the calendar cube is refused: it goes when cube.change takes the cube's date off. ${ONLY}`,
  input: Type.Object(
    {
      cube: CubeName("The cube that holds the join, such as orders."),
      to: CubeName("The cube it joins, such as customers."),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    cube: Type.String(),
    to: Type.String(),
    file: Type.String({ description: "The cube file in the client repo that held the join." }),
  }),
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ cube, to }, context) => ({ result: await removeJoin(context, cube, to) }),
});

/** cube.join.preview, cube.join.add, and cube.join.remove. */
export const cubeJoins: Command[] = [preview, add, remove];
