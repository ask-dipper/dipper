// source.declare (concept/connectors.md#declaring-raw-tables): the dbt source for the raw tables
// of a load Pipelines cleans no table of, such as a Google Sheets tab or a BigQuery table. dbt
// reads a raw table only where a source declares it, and Pipelines ships no declaration for
// tables a person names, so Dipper writes one from what the load wrote and the person's decisions
// on personal data, as publishing a pipe does for the pipe's tables (pipes/dbt-source.ts).
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  declaredNameOf,
  declaredText,
  PipePii,
  sourceFile,
  type DeclaredTable,
} from "../pipes/dbt-source.ts";
import { changeRepoFile } from "../repo/change.ts";
import { connectionOfLoad, unchanged } from "../sources/load-owner.ts";
import { presetOfLoad, readLibrary, readStaging } from "../sources/library.ts";
import { readRawTables } from "../sources/raw-read.ts";
import { placementOf } from "../sources/placement.ts";
import { listingOf, listedTables } from "../sources/tables.ts";
import { readClientYaml } from "../loads/current.ts";
import { FOR_AUTHORS } from "./model-drafts.ts";
import { datasetOf } from "./source-raw.ts";

/**
 * The type a source declares for a type Snowflake names its own way. Pipelines builds an empty
 * copy of the table from it when it checks the client's dbt project offline, so each is a type
 * DuckDB takes. Any other type is declared as the warehouse names it, in lowercase.
 */
const TYPES: Readonly<Record<string, string>> = {
  number: "decimal(38, 0)",
  timestamp_tz: "timestamp with time zone",
  timestamp_ltz: "timestamp with time zone",
  timestamp_ntz: "timestamp",
  variant: "json",
  object: "json",
  array: "json",
  binary: "blob",
};

/** dlt's own bookkeeping tables, which no model reads. */
const isBookkeeping = (table: string): boolean => table.toLowerCase().startsWith("_dlt_");

/** How a dbt model reads one table of the source. */
const readOf = (source: string, table: string): string => `{{ source('${source}', '${table}') }}`;

/**
 * The staging model's name for a table, as Pipelines' layer check asks: stg_<source>__<table>,
 * with two underscores only between the source and the table.
 */
const stagingName = (source: string, table: string): string =>
  `stg_${source}__${table.toLowerCase().replace(/_{2,}/gu, "_")}`;

/** Refuses a load whose source Pipelines builds cleaned tables for, which a model reads with ref(). */
async function mustNeedDeclaring(context: Context, load: string): Promise<void> {
  if (context.sources === undefined) {
    return;
  }
  const [presets, staging] = await Promise.all([
    readLibrary(context.sources),
    readStaging(context.sources),
  ]);
  const source = presetOfLoad(presets, load)?.source;
  const [cleaned] = Object.keys(staging?.by_source[source ?? ""] ?? {}).toSorted();
  if (source !== undefined && cleaned !== undefined) {
    throw new CommandError(
      "invalid_input",
      `Pipelines cleans ${source}'s tables itself, so a model reads them with ref(), such as {{ ref('${cleaned}') }}, and needs no source. source.tables lists them.`,
    );
  }
}

/**
 * Whether the load still writes the table. A table taken out of a source's tables in client.yaml
 * leaves its raw table in the dataset, which no load changes again, so it is declared no longer.
 */
async function stillWritten(
  context: Context,
  load: string,
  clientYaml: string | undefined,
): Promise<(table: string) => boolean> {
  const presets = context.sources === undefined ? [] : await readLibrary(context.sources);
  const preset = presetOfLoad(presets, load);
  if (preset === undefined) {
    return () => true;
  }
  const placement = placementOf(preset, connectionOfLoad(preset, load, clientYaml));
  const listed = listedTables(clientYaml, placement);
  return (table) => listed === undefined || listingOf(listed, table) !== undefined;
}

/** The tables the load wrote, each column with the type to declare, and the schema they are in. */
async function writtenBy(
  context: Context,
  load: string,
  dataset: string,
  checked: string | undefined,
): Promise<{ schema: string; tables: DeclaredTable[] }> {
  const written = await stillWritten(context, load, checked);
  const found = (await readRawTables(context, dataset)).filter(
    ({ name }) => !isBookkeeping(name) && written(name),
  );
  const [first] = found;
  if (first === undefined) {
    throw new CommandError(
      "invalid_input",
      `${load} has written no table yet. Start it with load.start, and declare its tables once it has run.`,
    );
  }
  const tables = found.map(({ name, columns }) => ({
    name,
    columns: Object.fromEntries(
      Object.entries(columns).map(([column, type]) => {
        const lower = type.toLowerCase();
        return [column, TYPES[lower] ?? lower];
      }),
    ),
  }));
  return { schema: first.schema, tables };
}

export const sourceDeclare = defineCommand({
  name: "source.declare",
  description:
    "Declares the raw tables a load wrote to dbt, for developers and Dipper's support account, so a dbt model can read them: writes a dbt source in the client's dbt project, from each table's columns as the warehouse has them now and your pii decisions, and commits it as you. For a load Pipelines builds no cleaned tables of, such as Google Sheets tabs or a BigQuery connection's tables: until its tables are declared, dbt refuses a model that reads them. Returns the source's name, its file, and for each table the source() a staging model reads it with, and that staging model's name and folder. Run it again after the load gains a table or a column, such as after source.table.add and the new table's first load: it writes the file anew, so give every decision again. For a source that lists its tables in client.yaml it declares only the tables listed. It reads the columns through Cube, starts nothing in Dagster, and builds nothing.",
  guidance:
    "Use after the first load of Google Sheets tabs, a BigQuery connection, or any load source.tables lists no tables for, before drafting a dbt model on it. Look at the tables with warehouse.query first, and ask the person which columns hold personal data. Then read each table with the source() this returns, in a staging model: never guess a source's name. Only a staging model reads a source(), so for each table draft stg_<source>__<table> in the folder staging/<source> with dbt.draft, check it, and publish it, before any mart, which reads the staging model with ref().",
  input: Type.Object(
    {
      load: Type.String({
        description: "The load whose raw tables to declare, by its name as load.list gives it.",
      }),
      pii: PipePii,
    },
    { additionalProperties: false },
  ),
  output: Type.Object({
    source: Type.String({ description: "The dbt source's name." }),
    file: Type.String({ description: "The sources file, in the client repo." }),
    tables: Type.Array(
      Type.Object({
        name: Type.String(),
        read: Type.String({
          description: "What a staging model's SQL reads the table with. A mart never reads it.",
        }),
        staging: Type.Object(
          {
            model: Type.String({ description: "The staging model's name for dbt.draft." }),
            folder: Type.String({ description: "The folder for dbt.draft." }),
          },
          {
            description:
              "The staging model to draft on the table before any mart. A mart reads it with ref().",
          },
        ),
      }),
    ),
  }),
  effects: "write",
  ...FOR_AUTHORS,
  run: async ({ load, pii }, context) => {
    if (context.cubeDrafts === undefined) {
      throw new CommandError(
        "not_set_up",
        "Reading a load's raw tables needs a folder Cube reads drafts from. Set DIPPER_DATA_DIR and have Cube mount its cube-drafts folder.",
      );
    }
    const dataset = await datasetOf(context, load);
    const name = declaredNameOf(dataset);
    const file = await sourceFile(context.repoDir, name);
    if (file === undefined) {
      throw new CommandError(
        "not_set_up",
        "This client repo has no dbt project in transform/, so there is nothing to declare the tables to.",
      );
    }
    await mustNeedDeclaring(context, load);
    const checked = await readClientYaml(context);
    const { schema, tables } = await writtenBy(context, load, dataset, checked);
    const text = declaredText(
      {
        name,
        description: `The raw tables the load ${load} writes.`,
        schema,
        by: { subject: "load", verb: "wrote" },
        loads: "load writes",
        comment: ` The raw tables of the load ${load}, written by Dipper's source.declare.\n A model reads one with source('${name}', '<table>').`,
      },
      tables,
      pii,
    );
    const result = {
      source: name,
      file,
      tables: tables.map((table) => ({
        name: table.name,
        read: readOf(name, table.name),
        staging: { model: stagingName(name, table.name), folder: `staging/${name}` },
      })),
    };
    return {
      result: await changeRepoFile(context, file, async () => {
        unchanged(await readClientYaml(context), checked);
        return { text, message: `Declare ${name}'s raw tables for dbt`, result };
      }),
    };
  },
});
