// source.declared (concept/connectors.md#declaring-raw-tables): reads the dbt sources declared in
// the client repo's dbt project so developers and the agent can inspect which raw tables are
// already declared, their source() expressions, column types, and personal-data decisions.
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  readDeclaredSources,
  type DeclaredSourceEntry,
  type DeclaredSourceTable,
} from "../sources/declared.ts";
import { FOR_AUTHORS, ONLY } from "./model-drafts.ts";

const DeclaredColumn = Type.Object({
  name: Type.String(),
  type: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  pii: Type.Optional(Type.Boolean()),
});

const DeclaredTableInfo = Type.Object({
  name: Type.String(),
  read: Type.String({
    description: "What a staging model's SQL reads the table with. A mart never reads it.",
  }),
  description: Type.Optional(Type.String()),
  columnCount: Type.Integer(),
  piiColumns: Type.Array(Type.String(), {
    description: "Columns marked pii: true in this table's declaration.",
  }),
  columns: Type.Optional(Type.Array(DeclaredColumn)),
});

const DeclaredSourceInfo = Type.Object({
  name: Type.String({ description: "The dbt source's name." }),
  schema: Type.Optional(Type.String()),
  description: Type.Optional(Type.String()),
  file: Type.String({ description: "The sources file in the client repo." }),
  tables: Type.Array(DeclaredTableInfo),
});

const DeclaredSourcesResult = Type.Object({
  sources: Type.Array(DeclaredSourceInfo),
});

const readOf = (source: string, table: string): string => `{{ source('${source}', '${table}') }}`;

function matchesSource(entry: DeclaredSourceEntry, asked: string): boolean {
  return entry.name.toLowerCase() === asked || entry.schema?.toLowerCase() === asked;
}

function filterSources(
  all: readonly DeclaredSourceEntry[],
  source: string | undefined,
): DeclaredSourceEntry[] {
  if (source === undefined) {
    return [...all];
  }
  const asked = source.trim().toLowerCase();
  const matched = all.filter((entry) => matchesSource(entry, asked));
  if (matched.length > 0) {
    return matched;
  }
  if (all.length === 0) {
    throw new CommandError(
      "not_found",
      "This dbt project declares no sources yet. source.declare declares raw tables once their load has run.",
    );
  }
  const names = [...new Set(all.map((entry) => entry.name))].toSorted();
  throw new CommandError(
    "not_found",
    `This dbt project declares no source named ${source}. It declares ${names.join(", ")}.`,
  );
}

function missingTableError(
  sources: readonly DeclaredSourceEntry[],
  table: string,
  askedSource: string | undefined,
): CommandError {
  if (sources.every((entry) => entry.tables.length === 0)) {
    return new CommandError(
      "not_found",
      askedSource === undefined
        ? "This dbt project declares no raw tables yet. source.declare declares raw tables once their load has run."
        : `Source ${askedSource} declares no tables yet.`,
    );
  }
  if (askedSource !== undefined) {
    const listed = [
      ...new Set(sources.flatMap((entry) => entry.tables.map((each) => each.name))),
    ].toSorted();
    return new CommandError(
      "not_found",
      `Source ${askedSource} declares no table named ${table}. It declares ${listed.join(", ")}.`,
    );
  }
  const pairs = sources
    .flatMap((entry) => entry.tables.map((each) => `${entry.name}.${each.name}`))
    .toSorted();
  return new CommandError(
    "not_found",
    `This dbt project declares no source table named ${table}. It declares ${pairs.join(", ")}.`,
  );
}

function filterByTable(
  sources: readonly DeclaredSourceEntry[],
  table: string | undefined,
  askedSource: string | undefined,
): DeclaredSourceEntry[] {
  if (table === undefined) {
    return [...sources];
  }
  const sought = table.trim().toLowerCase();
  const matched = sources
    .map((entry) => ({
      ...entry,
      tables: entry.tables.filter((each) => each.name.toLowerCase() === sought),
    }))
    .filter((entry) => entry.tables.length > 0);
  if (matched.length === 0) {
    throw missingTableError(sources, table, askedSource);
  }
  return matched;
}

function formatTable(
  sourceName: string,
  table: DeclaredSourceTable,
  options: { readonly detailed: boolean; readonly word: string; readonly sourceMatched: boolean },
) {
  const piiColumns = table.columns
    .filter((column) => column.pii === true)
    .map((column) => column.name);
  const base = {
    name: table.name,
    read: readOf(sourceName, table.name),
    ...(table.description === undefined ? {} : { description: table.description }),
    columnCount: table.columns.length,
    piiColumns,
  };
  if (options.word !== "") {
    const matching = table.columns.filter((column) =>
      column.name.toLowerCase().includes(options.word),
    );
    const tableMatched = options.sourceMatched || table.name.toLowerCase().includes(options.word);
    if (!tableMatched && matching.length === 0) {
      return undefined;
    }
    const kept = options.detailed || matching.length === 0 ? table.columns : matching;
    return { ...base, columns: kept.map((column) => ({ ...column })) };
  }
  return options.detailed
    ? { ...base, columns: table.columns.map((column) => ({ ...column })) }
    : base;
}

function formatSource(
  entry: DeclaredSourceEntry,
  options: { readonly detailed: boolean; readonly word: string },
) {
  const sourceMatched =
    options.word !== "" &&
    (entry.name.toLowerCase().includes(options.word) ||
      (entry.schema?.toLowerCase().includes(options.word) ?? false));
  const tables = entry.tables.flatMap(
    (table) => formatTable(entry.name, table, { ...options, sourceMatched }) ?? [],
  );
  if (tables.length === 0) {
    return undefined;
  }
  return {
    name: entry.name,
    ...(entry.schema === undefined ? {} : { schema: entry.schema }),
    ...(entry.description === undefined ? {} : { description: entry.description }),
    file: entry.file,
    tables,
  };
}

export const sourceDeclared = defineCommand({
  name: "source.declared",
  description: `Lists the raw dbt sources and tables declared in the client's dbt project, with each table's source() expression, column types, and personal-data (pii) decisions. With no input: every declared source and its tables with column counts and which columns are flagged pii. With source (by dbt source name or raw schema) or table: full columns with types and pii flags. With search: matching sources, tables, and columns. It reads only YAML files in the client repo, never the warehouse or Dagster. ${ONLY}`,
  guidance:
    "Use before source.declare to check which raw tables of a connection or custom pipe are already declared in dbt, what source() expression reads them, and which columns are already flagged as personal data. Unlike source.tables (which lists Pipelines' standard-library cleaned tables from the contract), this reads the client repo's dbt source YAML files directly.",
  input: Type.Object(
    {
      source: Type.Optional(
        Type.String({
          description: "A dbt source name (such as catalog) or raw schema (such as raw_catalog).",
        }),
      ),
      table: Type.Optional(
        Type.String({ description: "A declared table's name to return in detail." }),
      ),
      search: Type.Optional(
        Type.String({ description: "A word or part of one, such as email. Case doesn't matter." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: DeclaredSourcesResult,
  effects: "read",
  ...FOR_AUTHORS,
  run: async ({ source, table, search }, { repoDir }) => {
    const all = await readDeclaredSources(repoDir);
    const bySource = filterSources(all, source);
    const byTable = filterByTable(bySource, table, source);
    const word = search?.trim().toLowerCase() ?? "";
    const detailed = source !== undefined || table !== undefined;
    const sources = byTable.flatMap((entry) => formatSource(entry, { detailed, word }) ?? []);
    return { result: { sources } };
  },
});
