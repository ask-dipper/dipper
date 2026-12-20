// What a developer's query of the warehouse may be (concept/data-stack.md#querying-the-warehouse):
// one SELECT over the warehouse's tables. Cube runs it with its own read-only login, but Cube's
// DuckDB can also read files, its own settings, and other databases, so DuckDB's parser reads the
// query here first and refuses anything that would. Nothing runs here.
import Type from "typebox";
import { Value } from "typebox/value";
import { parseSql, renderSql } from "../db/parse-sql.ts";
import { CommandError } from "../errors.ts";
import { eachNode } from "./tree.ts";

/** A name's part SQL takes with no quotes: no path, dot, or space, so never a file. */
const PLAIN = /^[A-Za-z_][A-Za-z0-9_$]*$/u;

const OUTSIDE = "reads something other than the warehouse's tables";

/** How DuckDB's parser names what a query reads, other than a table, and why it's refused. */
const REFUSED_READS: Readonly<Record<string, string>> = {
  TABLE_FUNCTION: "reads a table function, such as read_csv. Name the warehouse's tables instead",
  SHOW_REF: "uses DESCRIBE, SHOW, or SUMMARIZE. Read information_schema.columns instead",
  COLUMN_DATA: OUTSIDE,
  DELIM_GET: OUTSIDE,
  BOUND_TABLE_REF: OUTSIDE,
  INVALID: OUTSIDE,
};

/** Functions that read DuckDB's settings or the server's environment, which hold Cube's keys. */
const REFUSED_FUNCTIONS = new Set(["current_setting", "getenv"]);

/** DuckDB's own catalogs and schema, which hold its settings and logs, not the client's data. */
const SYSTEM_CATALOGS = new Set(["system", "temp"]);
const SYSTEM_SCHEMA = "pg_catalog";
/** DuckDB's own views, by the start of their names, such as duckdb_settings or pg_settings. */
const SYSTEM_TABLE = /^(duckdb|pragma|sqlite|pg)_/iu;

const Parsed = Type.Object({
  error: Type.Literal(false),
  statements: Type.Array(Type.Unknown()),
});
const ParseError = Type.Object({ error: Type.Literal(true), error_message: Type.String() });
const Tree = Type.Record(Type.String(), Type.Unknown());
const Table = Type.Object({
  type: Type.Literal("BASE_TABLE"),
  catalog_name: Type.String(),
  schema_name: Type.String(),
  table_name: Type.String(),
});
const Call = Type.Object({ class: Type.Literal("FUNCTION"), function_name: Type.String() });

function refused(why: string): CommandError {
  return new CommandError("invalid_input", `The query ${why}.`);
}

/** Refuses a table whose name could be a file's path or is one of DuckDB's own. */
function checkTable(catalog: string, schema: string, table: string): void {
  const name = [catalog, schema, table].filter((part) => part !== "").join(".");
  if (![catalog, schema, table].every((part) => part === "" || PLAIN.test(part))) {
    throw refused(
      `reads ${name}, but each part of a table's name holds only letters, digits, _ and $`,
    );
  }
  const system =
    SYSTEM_CATALOGS.has(catalog.toLowerCase()) ||
    schema.toLowerCase() === SYSTEM_SCHEMA ||
    SYSTEM_TABLE.test(table);
  if (system) {
    throw refused(`reads ${name}, one of DuckDB's own tables. Read information_schema instead`);
  }
}

function recordTable(tree: Record<string, unknown>, tables: Set<string>): void {
  if (!Value.Check(Table, tree)) {
    return;
  }
  checkTable(tree.catalog_name, tree.schema_name, tree.table_name);
  const full = [tree.catalog_name, tree.schema_name, tree.table_name]
    .filter((part) => part !== "")
    .join(".");
  if (full !== "") {
    tables.add(full);
  }
}

const CteMap = Type.Object({
  cte_map: Type.Object({ map: Type.Array(Type.Object({ key: Type.String() })) }),
});

/** The names the query gives its own CTEs, which it then reads like tables. */
function cteNames(tree: unknown): Set<string> {
  const names = new Set<string>();
  eachNode(tree, (node) => {
    if (Value.Check(CteMap, node)) {
      for (const { key } of node.cte_map.map) {
        names.add(key.toLowerCase());
      }
    }
  });
  return names;
}

/** Walks the parsed query, refusing anything that reads more than the warehouse's tables. */
function check(tree: unknown, tables: Set<string>): void {
  if (Array.isArray(tree)) {
    for (const child of tree) {
      check(child, tables);
    }
    return;
  }
  if (!Value.Check(Tree, tree)) {
    return;
  }
  const kind = tree["type"];
  const read = "class" in tree || typeof kind !== "string" ? undefined : REFUSED_READS[kind];
  if (read !== undefined) {
    throw refused(read);
  }
  recordTable(tree, tables);
  if (Value.Check(Call, tree) && REFUSED_FUNCTIONS.has(tree.function_name.toLowerCase())) {
    throw refused(`calls ${tree.function_name}, which reads the server's settings`);
  }
  for (const child of Object.values(tree)) {
    check(child, tables);
  }
}

/**
 * Reads one SELECT, returning the canonical SQL and the base tables it reads.
 */
export async function checkSelectWithTables(
  sql: string,
): Promise<{ readonly select: string; readonly tables: string[] }> {
  const parsed = await parseSql(sql);
  if (Value.Check(ParseError, parsed)) {
    throw refused(`isn't one SELECT DuckDB can read: ${parsed.error_message}`);
  }
  if (!Value.Check(Parsed, parsed)) {
    throw new CommandError("upstream", "DuckDB couldn't read the query.");
  }
  if (parsed.statements.length !== 1) {
    throw refused("must be one SELECT, with no second statement");
  }
  const tables = new Set<string>();
  check(parsed.statements, tables);
  const select = await renderSql(sql);
  // Cube reads braces in a cube's SQL as its own.
  if (/[{}]/u.test(select)) {
    throw refused("can't hold { or }. Write chr(123) and chr(125) for them in text");
  }
  // A CTE is read by its bare name, and is the query's own, not one of the warehouse's tables.
  const ctes = cteNames(parsed.statements);
  return { select, tables: [...tables].filter((table) => !ctes.has(table.toLowerCase())) };
}

/**
 * Reads one SELECT, and returns it as DuckDB writes it back: no comment, no trailing semicolon.
 * Throws invalid_input for SQL that isn't one SELECT, or that reads a file, a table function,
 * DuckDB's own settings, or a table named with anything but plain names.
 */
export async function checkSelect(sql: string): Promise<string> {
  return (await checkSelectWithTables(sql)).select;
}
