// cube.join.preview, cube.join.add, and cube.join.remove (concept/metrics.md#joining-cubes): a
// many-to-one or one-to-one join between columns of two cubes.
import Type from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { addJoinTo, previewJoin, removeJoin } from "../cubes/join.ts";
import { CubeName, Joined, JoinInput, JoinPreview } from "../cubes/join-schema.ts";
import { DraftRef, withDraftsOf } from "./draft-overlay.ts";
import { FOR_AUTHORS, ONLY } from "./roles.ts";

const HOW =
  "Use column and to_column for a many-to-one join, or relationship one_to_one for unique keys on both sides. A dbt relationships test, or relates_to recorded with cube.review, can supply a single pair. One-to-one needs the cube's own column tested as unique in dbt or recorded as unique with cube.review, and Cube counts what was recorded. For composite keys give every pair in columns. Cube checks uniqueness unless dbt already does. For US geography, preview with just cube and to for a suggestion, or supply us_location using source columns or simple dimension names, each described in dbt or recorded with cube.review, also on a cube with SQL of its own. Confirm the location and coverage, then pass explicit fields to add. Use geo_states for states, geo_counties for counties, geo_cities for Census places, geo for metros. For existing US-only codes join directly to state_code, county_code, city_code or metro_code respectively. Never join ZIPs as geographic codes. Missing built-in references install alongside the first join. ZIP and coordinate lookups share their source fields across levels.";

const preview: Command = defineCommand({
  name: "cube.join.preview",
  description: `Shows a join between two cubes as it would be and writes nothing: its SQL, the joined cube's key with its rows and distinct values where Cube counted them, and warnings. Cube runs a query across the join from a draft the live model never holds. It reads the open drafts of both cubes, so a join can be previewed on a cube nobody has published. ${HOW} ${ONLY} Show it to the person before cube.join.add.`,
  input: JoinInput,
  output: Type.Object({
    ...JoinPreview.properties,
    drafts: Type.Array(DraftRef, {
      description:
        "The open drafts of the two cubes the preview read. Publish them before cube.join.add.",
    }),
  }),
  effects: "read",
  ...FOR_AUTHORS,
  run: async (input, live) => {
    const {
      result,
      drafts,
      warnings: left,
    } = await withDraftsOf(live, [input.cube, input.to], async (over) => previewJoin(over, input));
    return { result: { ...result, warnings: [...result.warnings, ...left], drafts } };
  },
});

const add: Command = defineCommand({
  name: "cube.join.add",
  description: `Joins one cube to another in the model, so a metric of the first can be split by the second's dimensions, and commits the change as the person. ${HOW} Cube must run a query across the join first; if it can't, or the joined key repeats, nothing is written. Refused when either cube already joins the other, or for a composite join on a cube with SQL of its own written by hand. Also refused for the calendar cube, which Dipper joins itself when cube.change sets the cube's date. ${ONLY} Run cube.join.preview first and show the person what it found.`,
  input: JoinInput,
  output: Joined,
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
