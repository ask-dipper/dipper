// The client a plugin's reference files are fitted for, worked out from the client's own repo and
// warehouse (concept/plugins.md#fitted-to-the-client): how its dbt project reaches cleaned
// tables, the SQL its warehouse speaks, and where its marts are as a cube names a table.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import type { Context } from "../command.ts";
import { tablesOf } from "../model/reads.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { projectFiles, readMarts } from "../marts/dbt.ts";
import { readModel } from "../model/model.ts";
import { dbtSqlOf } from "../warehouse/settings.ts";
import {
  PLUGIN_MODELS,
  stagedTables,
  type DbtTarget,
  type Reference,
  type ReferenceTarget,
} from "./reference.ts";

const Sources = Type.Object({
  sources: Type.Array(
    Type.Object({
      name: Type.String(),
      tables: Type.Optional(Type.Array(Type.Object({ name: Type.String() }))),
    }),
  ),
});

/** The dbt sources the project's YAML declares, each with its tables. */
export async function declaredSources(
  repoDir: string,
  files: readonly string[],
): Promise<{ name: string; tables: string[] }[]> {
  const yaml = files.filter((file) => /\.ya?ml$/.test(file));
  const read = await Promise.all(
    yaml.map(async (file) => {
      const value: unknown = parse(await readFile(join(repoDir, file), "utf8"));
      return Value.Check(Sources, value) ? value.sources : [];
    }),
  );
  return read.flat().map(({ name, tables = [] }) => ({ name, tables: tables.map((t) => t.name) }));
}

/**
 * How the client's models name a cleaned table. A client Pipelines builds reaches them as models
 * of the toolkit's package. Any other names the dbt source that holds every table the plugin
 * reads.
 */
async function stagingOf(
  context: Context,
  reference: Reference,
): Promise<ReferenceTarget["staging"]> {
  if ((await readClientYaml(context)) !== undefined) {
    return "ref";
  }
  const { folders, files } = await projectFiles(context.repoDir);
  if (!folders.includes(PLUGIN_MODELS)) {
    throw new CommandError(
      "invalid_file",
      `A plugin's models go in ${PLUGIN_MODELS}, which isn't one of the dbt project's model folders.`,
    );
  }
  const tables = stagedTables(reference);
  const sources = await declaredSources(context.repoDir, files);
  const holds = sources.find((source) => tables.every((table) => source.tables.includes(table)));
  if (holds === undefined) {
    throw new CommandError(
      "not_set_up",
      `No dbt source in the client's project has the cleaned tables the ${reference.name} plugin reads: ${tables.join(", ")}. Turn on and load its sources first.`,
    );
  }
  return { source: holds.name };
}

/** The SQL the client's warehouse speaks, where a plugin's SQL is written for it. */
function pluginSqlOf(context: Context): DbtTarget["sql"] {
  const kind = context.warehouse?.kind ?? "duckdb";
  const sql = dbtSqlOf(kind);
  if (sql === "snowflake" || sql === "duckdb") {
    return sql;
  }
  throw new CommandError(
    "not_set_up",
    `Plugins are written for DuckDB, DuckLake, and Snowflake, and this warehouse is ${kind}.`,
  );
}

/**
 * Where the client's marts are, as its cubes name a table: what the cubes on the project's own
 * models put before the model's name. Named by hand where no cube settles it.
 */
async function martsOf(context: Context, named: string | undefined): Promise<string> {
  const [cubes, marts] = await Promise.all([
    readModel(context.repoDir),
    readMarts(context.repoDir),
  ]);
  const models = new Set(marts.map(({ name }) => name));
  const prefixes = new Set(
    cubes.flatMap(({ cube }) =>
      tablesOf(cube).flatMap((table) => {
        const dot = table.lastIndexOf(".");
        return dot > 0 && models.has(table.slice(dot + 1)) ? [table.slice(0, dot)] : [];
      }),
    ),
  );
  const [only, ...more] = [...prefixes];
  if (named !== undefined) {
    return named;
  }
  if (only === undefined || more.length > 0) {
    throw new CommandError(
      "invalid_input",
      only === undefined
        ? "No cube here reads a dbt model yet, so say where the marts' tables are with marts, such as lake.marts or ANALYTICS.PRODUCTION_MARTS. warehouse.get names the database."
        : `The cubes here read marts from ${[...prefixes].join(" and ")}. Say which the plugin's cubes read with marts.`,
    );
  }
  return only;
}

/** The client a plugin's reference files are fitted for. Throws where its marts can't be placed. */
export async function referenceTarget(
  context: Context,
  reference: Reference,
  marts: string | undefined,
): Promise<ReferenceTarget> {
  const staging = await stagingOf(context, reference);
  return { staging, sql: pluginSqlOf(context), marts: await martsOf(context, marts) };
}
