// mart.list and mart.get: the client's dbt marts as its dbt project describes them. Nothing here
// asks the warehouse, and no rows are read: only the files in the client repo. The list is short,
// a line for each mart, since a client can have hundreds, and mart.get returns one mart's columns.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { dbtRef } from "../dbt/reference.ts";
import { CommandError } from "../errors.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { feedsOf, readFeeds } from "../marts/feeds.ts";
import { ModelDetail, ModelSummary } from "../marts/results.ts";
import { cubesByMart, cubesOn } from "../model/reads.ts";
import { readModel } from "../model/model.ts";
import { martRows } from "./mart-rows.ts";
import { martSql } from "./mart-sql.ts";
import { FOR_WAREHOUSE_READERS } from "./roles.ts";

/** Whether the mart's name, its description, or one of its columns' names holds the word. */
function holds(mart: Mart, word: string): boolean {
  const texts = [mart.name, mart.description ?? "", ...mart.columns.map(({ name }) => name)];
  return texts.some((text) => text.toLowerCase().includes(word));
}

const martList = defineCommand({
  name: "mart.list",
  description:
    "Lists the dbt models in the client's dbt project, marts and any others, and its seeds and snapshots, by name: each one's description, its layer (staging, intermediate, or mart), how many columns the project's YAML describes, what feeds it (the models and staging tables its SQL reads), the models that read it, and the cubes already on it. With search, only the marts whose name, description, or a column's name holds the word. mart.get returns one mart's columns. It reads only files in the client repo, never the warehouse, and a mart the YAML doesn't describe has no columns. Developers, people with the warehouse scope and Dipper's support account only.",
  input: Type.Object(
    {
      search: Type.Optional(
        Type.String({ description: "A word or part of one, such as refund. Case doesn't matter." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(ModelSummary),
  effects: "read",
  thread: true,
  ...FOR_WAREHOUSE_READERS,
  run: async ({ search }, { repoDir }) => {
    const [marts, model, feeds] = await Promise.all([
      readRelations(repoDir),
      readModel(repoDir),
      readFeeds(repoDir),
    ]);
    const word = search?.trim().toLowerCase() ?? "";
    const selected = marts.filter((mart) => holds(mart, word));
    const readers = cubesByMart(
      model,
      selected.map(({ name }) => name),
    );
    return {
      result: selected.map(({ uniqueTogether: _together, ...mart }) => ({
        ...mart,
        columns: mart.columns.length,
        cubes: (readers.get(mart.name) ?? []).map(({ name }) => name),
        ...feedsOf(feeds, mart.name),
      })),
    };
  },
});

const martGet = defineCommand({
  name: "mart.get",
  description:
    "Returns one mart of the client's dbt project as the project's YAML describes it: its description, its columns with their descriptions, and what dbt's tests say of a column, which is whether it is unique, never empty, or points to another mart's column. Also how to read it in dbt, what feeds it (the models and staging tables its SQL reads), the models that read it, and the cubes already on it. For a pass-through staging model with no model YAML, columns come from its declared source YAML. For library-hosted staging models outside the client repo, use source.tables or warehouse.catalog for columns and warehouse.query for rows. It reads only files in the client repo, never the warehouse, so it returns no rows. Developers, people with the warehouse scope and Dipper's support account only.",
  input: Type.Object(
    { name: Type.String({ description: "The mart's name, as mart.list gives it." }) },
    { additionalProperties: false },
  ),
  output: ModelDetail,
  effects: "read",
  thread: true,
  ...FOR_WAREHOUSE_READERS,
  run: async ({ name }, { repoDir }) => {
    const [marts, model, feeds] = await Promise.all([
      readRelations(repoDir),
      readModel(repoDir),
      readFeeds(repoDir),
    ]);
    const mart = marts.find((each) => each.name === name);
    if (mart === undefined) {
      throw new CommandError(
        "not_found",
        `The dbt project has no mart named ${name}. See the marts with mart.list.`,
      );
    }
    const { uniqueTogether, ...about } = mart;
    return {
      result: {
        ...about,
        dbtRef: dbtRef(name),
        columns: [...mart.columns],
        ...(uniqueTogether === undefined
          ? {}
          : { uniqueTogether: uniqueTogether.map((columns) => [...columns]) }),
        cubes: cubesOn(model, name).map((cube) => cube.name),
        ...feedsOf(feeds, name),
      },
    };
  },
});

/** The commands that read the dbt project's models. */
export const martCommands = [martList, martGet, martRows, martSql];
