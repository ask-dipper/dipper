// source.tables: the tables each source in Dipper's standard library produces, with their
// columns (concept/connectors.md#what-a-source-loads). It reads the contract.json of the toolkit
// the client pins, never the warehouse, so it says what a source's loads build, not what has
// loaded. A page that lists every connector's tables can draw from the same answer.
import Type, { type Static } from "typebox";
import { defineCommand } from "../command.ts";
import { dbtRef } from "../dbt/reference.ts";
import { CommandError } from "../errors.ts";
import { readClientYaml } from "../loads/current.ts";
import { clientBlocks } from "../toolkit/client-yaml.ts";
import { readStaging, type Staging } from "../toolkit/library.ts";
import { sourcesOf } from "../sources/setup.ts";
import type { SourceTable } from "../sources/tables-result.ts";
import { CleanedTables } from "../sources/tables-result.ts";
import { FOR_WAREHOUSE_READERS, READERS_ONLY } from "./roles.ts";

type Columns = Staging["by_source"][string][string];

/** What was asked for: one source or all, and a lowercase word or none. */
interface Asked {
  readonly source?: string | undefined;
  readonly word: string;
}

/** The table as the answer shows it, or undefined when a search finds nothing in it. */
function tableOf(
  name: string,
  columns: Columns,
  asked: Asked,
): Static<typeof SourceTable> | undefined {
  const matching = columns.filter((column) => column.name.toLowerCase().includes(asked.word));
  if (!name.toLowerCase().includes(asked.word) && matching.length === 0) {
    return undefined;
  }
  const common = { name, dbtRef: dbtRef(name), columnCount: columns.length };
  if (asked.source !== undefined) {
    return { ...common, columns: [...columns] };
  }
  return asked.word === "" ? common : { ...common, columns: matching };
}

/** The sources to answer for: the one named, or all of them. */
function sourcesAsked(staging: Staging, source: string | undefined): string[] {
  const names = Object.keys(staging.by_source).toSorted();
  if (source === undefined) {
    return names;
  }
  if (!names.includes(source)) {
    throw new CommandError(
      "not_found",
      `Dipper Connectors publishes no tables for a source named ${source}. It publishes them for ${names.join(", ")}.`,
    );
  }
  return [source];
}

export const sourceTables = defineCommand({
  name: "source.tables",
  description: `Lists the tables each source in Dipper's standard library produces once it loads, such as Shopify orders' order tags, discount codes, and refunds, with each table's dbt reference, columns, types, and which columns hold personal data (pii). These are the staging tables a dbt model reads, so a column here that no mart or cube has can be added by a developer; one that isn't here isn't loaded at all. With no input: every source's tables by name. With source: every column of that source's tables. With search: the tables and columns whose name holds the word, across sources. It reads Dipper Connectors' published list, never the warehouse, so it says what a source's loads build, not whether rows have arrived: load.list says when it last loaded. ${READERS_ONLY}`,
  guidance:
    "Use when someone asks whether a tool's data includes something, such as order tags or a customer's email, and no cube or mart has it: search here before saying it isn't available or that you can't tell. Also use before writing a dbt model, to name the tables and columns it reads. Where a source with named connections, such as VeraCore, lists its tables under the source's name, they hold every connection's rows: their connection column says which, and the same ID can come from two connections, so a model joins and keys on connection too. A column with pii true holds personal data: give pii true to every model or cube column that carries its values. A column with no pii comes from a toolkit too old to say: ask the person.",
  input: Type.Object(
    {
      source: Type.Optional(
        Type.String({ description: "A source's name, as source.list gives it." }),
      ),
      search: Type.Optional(
        Type.String({ description: "A word or part of one, such as tag. Case doesn't matter." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: CleanedTables,
  effects: "read",
  ...FOR_WAREHOUSE_READERS,
  run: async ({ source, search }, context) => {
    const [staging, clientYaml] = await Promise.all([
      readStaging(sourcesOf(context)),
      readClientYaml(context),
    ]);
    const asked = { source, word: search?.trim().toLowerCase() ?? "" };
    const blocks = clientBlocks(clientYaml);
    const sources = sourcesAsked(staging, source)
      .map((name) => ({
        source: name,
        added: blocks.has(["sources", name]),
        tables: Object.entries(staging.by_source[name] ?? {})
          .toSorted(([a], [b]) => a.localeCompare(b))
          .flatMap(([table, columns]) => tableOf(table, columns, asked) ?? []),
      }))
      .filter(({ tables }) => tables.length > 0);
    return { result: { schema: staging.schema, sources } };
  },
});
