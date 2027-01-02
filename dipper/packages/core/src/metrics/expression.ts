// Reads the SQL a new metric is written in (concept/metrics.md#adding-a-metric): one expression
// over its cube's own columns and metrics. Cube pastes a measure's SQL into its query as written,
// so an expression that held a subquery could read any table in the lake, past every access
// policy. DuckDB's parser reads the expression here; nothing runs. On Snowflake, the parts of
// Snowflake's SQL DuckDB's parser doesn't know, such as a path into a VARIANT column, are read as
// the column they start from first.
import type { Static } from "typebox";
import Type from "typebox";
import { Value } from "typebox/value";
import { parseSql } from "../db/parse-sql.ts";
import { CommandError } from "../errors.ts";
import type { Warehouse } from "../warehouse-settings.ts";

/** What an expression reads. */
export interface Expression {
  /** The cube's own columns it names, such as order_value. */
  readonly columns: readonly string[];
  /** The members it names in braces, such as count or margins.cost_of_goods_sold. */
  readonly refs: readonly string[];
}

/** What the expression is part of, as errors name it. */
type Owner = "metric" | "dimension" | "segment";

/** Cube's own name for the cube a member is in. */
const CUBE = /\{CUBE\}\./g;
const BRACES = /\{([^{}]*)\}/g;
const MEMBER = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
/** What a member in braces is read as while DuckDB parses the expression. */
const REF_PREFIX = "dipper_ref_";

const Tree = Type.Record(Type.String(), Type.Unknown());
const ColumnRef = Type.Object({
  class: Type.Literal("COLUMN_REF"),
  column_names: Type.Array(Type.String()),
  query_location: Type.Optional(Type.Number()),
});
type ColumnRef = Static<typeof ColumnRef>;

/**
 * The time, which SQL lets an expression name without brackets, such as CURRENT_TIMESTAMP.
 * DuckDB's parser reads each as a column, and only later as the time; Snowflake reads them the
 * same. Spelled in quotes, the name is a column.
 */
const NOW = new Set([
  "current_timestamp",
  "current_date",
  "current_time",
  "localtime",
  "localtimestamp",
]);

/** A node DuckDB's parser names, and why a metric can't hold it. */
const REFUSED: Readonly<Record<string, string>> = {
  SUBQUERY: "a subquery",
  WINDOW: "a window function",
  STAR: "*",
};

/**
 * Reads one SQL expression, such as `quantity * unit_price` or `{order_value} / NULLIF({count}, 0)`.
 * `what` names it in errors, such as "sql". Throws invalid_input for SQL that isn't one expression,
 * that holds a subquery or a window function, or that names another table's column.
 */
export async function readExpression(
  sql: string,
  what: string,
  of: Owner = "metric",
  warehouse?: Warehouse,
): Promise<Expression> {
  const refused = (part: string, why: string): CommandError => refusedFor(of, part, why);
  // Cube pastes the text inside its own SQL, where a comment would swallow what follows it.
  if (/--|\/\*/.test(sql)) {
    throw refused(what, "can't hold a comment");
  }
  const refs: string[] = [];
  const plain = sql.replace(CUBE, "").replace(BRACES, (_, inner: string) => {
    if (!MEMBER.test(inner)) {
      throw refused(what, `{${inner}} isn't a metric's or dimension's name`);
    }
    refs.push(inner);
    return `${REF_PREFIX}${String(refs.length - 1)}`;
  });
  const columns = new Set<string>();
  const read = `SELECT ${warehouse === "snowflake" ? fromSnowflake(plain, what, of) : plain}`;
  const named = columnRefs(await parse(read, what, of), what, of);
  for (const { column_names: names } of named.filter((ref) => !isNow(ref, read))) {
    const [name = "", ...rest] = names;
    if (rest.length > 0) {
      throw refused(what, `${names.join(".")} names another table. Name this cube's columns only`);
    }
    if (!name.startsWith(REF_PREFIX)) {
      columns.add(name);
    }
  }
  return { columns: [...columns], refs: [...new Set(refs)] };
}

/**
 * Quoted text or a name, whole, or the // that starts a comment outside them. A name can hold $$,
 * which starts no text there.
 */
const SNOWFLAKE_TOKEN = /'(?:[^'\\]|\\[\s\S])*'|"[^"]*"|[A-Za-z_][\w$]*|\$\$[\s\S]*?\$\$|\/\//g;

/**
 * Snowflake's SQL as DuckDB's parser reads it. Snowflake ends 'O\'Brien' at its last quote, where
 * DuckDB would end it at the second, so what each counts as text, not SQL, has to be made to agree.
 */
function fromSnowflake(sql: string, what: string, of: Owner): string {
  const plain = sql.replace(SNOWFLAKE_TOKEN, (found) => {
    if (found === "//") {
      throw refusedFor(of, what, "can't hold a comment");
    }
    return found.startsWith("'")
      ? found.replace(/\\([\s\S])/g, (_, next: string) => (next === "'" ? "''" : next))
      : found;
  });
  return withoutPaths(plain);
}

const NAME = String.raw`(?:[A-Za-z_][A-Za-z0-9_$]*|"[^"]*")`;
const INDEX = String.raw`\[(?:\d+|'[^']*'|"[^"]*")\]`;
/**
 * A path into a semi-structured column, such as payload:customer.id or tags[0]:name, after its
 * column. Only an index comes before the first colon, so a table's column, t.col:x, never reads as t.
 * Quoted text and a name in quotes match whole first, so a path never starts inside one.
 */
const QUOTED_OR_PATH = new RegExp(
  String.raw`'[^']*'|"[^"]*"|(?<![\w$])\$\$[\s\S]*?\$\$|(?<![.\w$"])([A-Za-z_][A-Za-z0-9_$]*)(?:${INDEX})*(?::(?!:)${NAME}(?:\.${NAME}|${INDEX})*)+`,
  "g",
);

/** The expression with each semi-structured path read as the column it starts from, as Snowflake writes it. */
function withoutPaths(sql: string): string {
  return sql.replace(QUOTED_OR_PATH, (found, column?: string) => column ?? found);
}

/** Whether the parser's column is the time, named without quotes, in the statement it read. */
function isNow({ column_names: names, query_location: at }: ColumnRef, statement: string): boolean {
  const [name = "", ...rest] = names;
  return (
    rest.length === 0 && NOW.has(name.toLowerCase()) && at !== undefined && statement[at] !== '"'
  );
}

/** The tree of a SELECT of one expression, from DuckDB's parser. */
async function parse(sql: string, what: string, of: Owner): Promise<unknown> {
  const refused = (part: string, why: string): CommandError => refusedFor(of, part, why);
  const parsed = await parseSql(sql);
  if (parsed.error) {
    throw refused(what, `isn't SQL DuckDB can read: ${parsed.error_message}`);
  }
  const [statement, ...more] = parsed.statements;
  if (statement === undefined || more.length > 0 || !isOneExpression(statement.node)) {
    throw refused(what, "must be one expression, with no FROM, WHERE, or second statement");
  }
  return statement.node["select_list"];
}

const OneExpression = Type.Object({
  type: Type.Literal("SELECT_NODE"),
  select_list: Type.Tuple([Type.Object({ alias: Type.Literal("") })]),
  from_table: Type.Object({ type: Type.Literal("EMPTY") }),
  where_clause: Type.Null(),
  group_expressions: Type.Array(Type.Unknown(), { maxItems: 0 }),
  having: Type.Null(),
  qualify: Type.Null(),
  modifiers: Type.Array(Type.Unknown(), { maxItems: 0 }),
});

function isOneExpression(node: unknown): boolean {
  return Value.Check(OneExpression, node);
}

/** Every column the tree names. Throws at a node a metric can't hold. */
function columnRefs(tree: unknown, what: string, of: Owner): ColumnRef[] {
  if (Array.isArray(tree)) {
    return tree.flatMap((child: unknown) => columnRefs(child, what, of));
  }
  if (!Value.Check(Tree, tree)) {
    return [];
  }
  const kind = tree["class"];
  const reason = typeof kind === "string" ? REFUSED[kind] : undefined;
  if (reason !== undefined) {
    throw refusedFor(of, what, `can't hold ${reason}`);
  }
  if (Value.Check(ColumnRef, tree)) {
    return [tree];
  }
  return Object.values(tree).flatMap((child) => columnRefs(child, what, of));
}

function refusedFor(of: Owner, what: string, why: string): CommandError {
  return new CommandError("invalid_input", `The ${of}'s ${what} ${why}.`);
}
