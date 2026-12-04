// cube.change (concept/metrics.md#changing-a-cube): admins, developers, and Dipper's support
// account change a cube's own title, description, icon, date, sources, lookups, mart, table, and key. The in-app agent has it too, and
// asks the person first.
import { defineCommand } from "../command.ts";
import { changeCube, CubeChange } from "../cubes/change.ts";
import { CubeDetails } from "../cubes/change-result.ts";
import { FOR_AUTHORS } from "./model-drafts.ts";

export const cubeChange = defineCommand({
  name: "cube.change",
  description:
    "Changes a cube's own title, description, icon, date, sources, and lookups, the mart and table it reads, and its key, in the model, and commits the change as the person. Developers and Dipper's support account only. It works on any cube, added from Dipper or written by hand, and changes only the lines it must. What is left out stays as it is. None of these changes how a metric is calculated: the icon shows beside the cube on the Data page, the date is the time dimension Home tiles and previews count the cube's metrics by, the sources are what its freshness is read from, and the lookups are other dbt marts the cube reads beside its own, such as dim_products on order lines, so their columns can be its dimensions. A lookup must match at most one row for each of the cube's rows, so no row counts twice: Cube counts a key dbt doesn't test first. Cube must run the cube as changed first; if it can't, nothing is written. A new mart must have every column the cube's members read, and a new key is counted by Cube first unless dbt tests it, as for cube.draft. The cube's name in queries, its metrics, its dimensions, and who sees it stay as they are.",
  input: CubeChange,
  output: CubeDetails,
  effects: "write",
  ...FOR_AUTHORS,
  run: async (change, context) => ({ result: await changeCube(context, change) }),
});
