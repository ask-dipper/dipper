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
  "The join is many rows of cube to one row of to, or one to one with relationship one_to_one, on matching columns of the two cubes. A single pair can come from a dbt relationships test when both cubes read dbt marts; otherwise name column and to_column. For a US metro CBSA column use to: geo and to_column: metro_code. If absent, preview checks the built-in US metro cube and add installs it alongside the join. Never join a ZIP directly to this code. For a composite join, give every pair in columns. Cube checks that the joined key is unique unless dbt already tests the single joined column for uniqueness.";

const preview: Command = defineCommand({
  name: "cube.join.preview",
  description: `Shows a join between two cubes as it would be and writes nothing: its SQL, the joined cube's key with its rows and distinct values where Cube counted them, and warnings. Cube runs a query across the join from a draft the live model never holds. ${HOW} ${ONLY} Show it to the person before cube.join.add.`,
  input: JoinInput,
  output: Type.Object({
    ...Joined,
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
