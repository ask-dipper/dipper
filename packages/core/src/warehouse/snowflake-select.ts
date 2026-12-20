// One read-only query, checked in the Snowflake dialect before Cube gets a draft.
// sqlparser's WASM returns tagged objects. Check the actual tags, including in
// CTEs, joins, window expressions, set operations and scalar subqueries.
import { format, init, Parser, ParserError, SnowflakeDialect } from "@guanmingchiu/sqlparser-ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { snowflakeOrder } from "./snowflake-order.ts";
import { eachNode } from "./tree.ts";

const Identifier = Type.Object({
  value: Type.String(),
  quote_style: Type.Optional(Type.Literal('"')),
});
const Parts = Type.Array(Identifier, { minItems: 1, maxItems: 4 });
const Name = Type.Array(Type.Object({ Identifier }), { minItems: 1, maxItems: 3 });
const Named = Type.Object({ name: Name });
const RecordNode = Type.Record(Type.String(), Type.Unknown());
const Statement = Type.Tuple([
  Type.Object({
    Query: Type.Object({
      body: RecordNode,
      order_by: Type.Optional(RecordNode),
    }),
  }),
]);

// Only ordinary table reads and expressions. No INTO, locks, stage syntax,
// variable placeholders, file formats, table functions or statements inside a CTE.
// A new nonempty field in the parser must be reviewed before it can pass.
const FIELDS = new Set(
  `
  with recursive cte_tables query body Query Select SetOperation left right op set_quantifier
  flavor distinct projection from selection group_by having qualify top quantity Constant
  alias explicit name columns relation Table Derived subquery joins join_operator
  Join Inner Left LeftOuter Right RightOuter Full FullOuter CrossJoin On Using
  UnnamedExpr ExprWithAlias Wildcard QualifiedWildcard ObjectName Identifier CompoundIdentifier
  value quote_style expr Value Number SingleQuotedString Boolean TypedString data_type
  BinaryOp UnaryOp Nested Case operand conditions condition result else_result Cast kind
  Custom Decimal Numeric Precision PrecisionAndScale Varchar Length IntegerLength
  IsNull IsNotNull IsTrue IsFalse IsNotTrue IsNotFalse IsDistinctFrom IsNotDistinctFrom
  Like ILike pattern Between high low negated In target List Subquery Exists
  Function parameters args duplicate_treatment Unnamed Expr over WindowSpec partition_by
  window_frame units start_bound end_bound Preceding Following filter
  order_by options sort nulls_first Expressions limit_clause LimitOffset limit offset rows fetch
`
    .trim()
    .split(/\s+/u),
);

// Named, unqualified built-ins only. UDFs and external, system and session
// functions can reach outside the tables a developer asked to inspect.
const FUNCTIONS = new Set(
  `
  COUNT COUNT_IF SUM AVG MIN MAX MEDIAN STDDEV VARIANCE APPROX_COUNT_DISTINCT
  ROW_NUMBER RANK DENSE_RANK PERCENT_RANK NTILE LEAD LAG FIRST_VALUE LAST_VALUE
  ABS ROUND FLOOR CEIL CEILING MOD POWER SQRT GREATEST LEAST DIV0
  COALESCE IFNULL NVL NULLIF IFF ZEROIFNULL NULLIFZERO
  CONCAT CONCAT_WS LENGTH LEFT RIGHT LOWER UPPER TRIM LTRIM RTRIM SUBSTR SUBSTRING
  SPLIT_PART REPLACE STARTSWITH ENDSWITH CONTAINS REGEXP_LIKE REGEXP_REPLACE
  DATE DATEADD DATEDIFF DATE_TRUNC DATE_PART DAY MONTH YEAR DAYOFWEEK LAST_DAY
  CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP TO_DATE TRY_TO_DATE TO_CHAR TO_VARCHAR
  TO_NUMBER TRY_TO_NUMBER TO_DECIMAL TRY_TO_DECIMAL TO_TIMESTAMP TO_TIMESTAMP_NTZ
  TRY_TO_TIMESTAMP TRY_TO_TIMESTAMP_NTZ
`
    .trim()
    .split(/\s+/u),
);

const refused = (why: string) =>
  new CommandError("invalid_input", `Snowflake needs one read-only SELECT. ${why}`);

function identifier(id: Static<typeof Identifier>): string {
  const name = id.value.toUpperCase();
  if (id.quote_style === undefined && !/^[A-Za-z_][A-Za-z0-9_$]*$/u.test(id.value)) {
    throw refused("Use ordinary identifiers or double-quoted names.");
  }
  if (
    name === "NEXTVAL" ||
    (/^(?:CURRENT_|SYSTEM\$|METADATA\$|SESSION_|LAST_QUERY_ID$|USER$)/u.test(name) &&
      !FUNCTIONS.has(name) &&
      id.quote_style === undefined)
  ) {
    throw refused("Session settings and sequences cannot be read here.");
  }
  return name;
}

function checkTable(node: unknown, tables: Set<string>) {
  if (!Value.Check(Named, node) || ("args" in node && node.args !== undefined)) {
    throw refused("Name a table directly. Table functions and dynamic names cannot be used.");
  }
  const names = node.name.map((part) => identifier(part.Identifier));
  if (
    names.some((name) => /[@/\\:]/u.test(name) || name === "SNOWFLAKE" || name === "ACCOUNT_USAGE")
  ) {
    throw refused("Read warehouse tables only. Files, stages and account views are unavailable.");
  }
  if (
    names.includes("INFORMATION_SCHEMA") &&
    (names.at(-2) !== "INFORMATION_SCHEMA" || !["COLUMNS", "TABLES"].includes(names.at(-1) ?? ""))
  ) {
    throw refused("Only INFORMATION_SCHEMA.TABLES and INFORMATION_SCHEMA.COLUMNS are available.");
  }
  tables.add(node.name.map((part) => part.Identifier.value).join("."));
}

function checkFunction(node: unknown) {
  if (Value.Check(Named, node) && node.name.length === 1) {
    const id = node.name[0]?.Identifier;
    if (id && !id.quote_style && FUNCTIONS.has(id.value.toUpperCase())) {
      return;
    }
  }
  throw refused("Use a supported built-in function, such as COUNT or ROW_NUMBER.");
}

function checkMember(field: string, part: unknown, tables: Set<string>) {
  if (!FIELDS.has(field)) {
    throw refused("Use table reads, expressions and read-only subqueries only.");
  }
  switch (field) {
    case "Table":
      checkTable(part, tables);
      break;
    case "Function":
      checkFunction(part);
      break;
    case "Identifier":
      if (!Value.Check(Identifier, part)) {
        throw refused("Use double quotes around names.");
      }
      identifier(part);
      break;
    case "CompoundIdentifier":
      if (!Value.Check(Parts, part)) {
        throw refused("Use qualified column names.");
      }
      part.forEach(identifier);
      break;
    default:
      // Other admitted nodes only need their children checked.
      break;
  }
}

function omitted(key: string, value: unknown): boolean {
  return (
    value === undefined ||
    value === false ||
    value === null ||
    (Array.isArray(value) && value.length === 0) ||
    key === "span" ||
    key.endsWith("_token")
  );
}

function checkTree(node: unknown, tables: Set<string>, depth = 0): void {
  if (depth > 100) {
    throw refused("Simplify the nested expressions.");
  }
  if (Array.isArray(node)) {
    for (const part of node) {
      checkTree(part, tables, depth + 1);
    }
    return;
  }
  if (!Value.Check(RecordNode, node)) {
    return;
  }
  for (const [field, part] of Object.entries(node)) {
    if (omitted(field, part)) {
      continue;
    }
    checkMember(field, part, tables);
    checkTree(part, tables, depth + 1);
  }
}

const parser = new Parser(new SnowflakeDialect()).withRecursionLimit(64);

const Ctes = Type.Object({
  cte_tables: Type.Array(
    Type.Object({ alias: Type.Object({ name: Type.Object({ value: Type.String() }) }) }),
  ),
});

/** The names the query gives its own CTEs, which it then reads like tables. */
function cteNames(query: unknown): Set<string> {
  const names = new Set<string>();
  eachNode(query, (node) => {
    if (Value.Check(Ctes, node)) {
      for (const { alias } of node.cte_tables) {
        names.add(alias.name.value.toUpperCase());
      }
    }
  });
  return names;
}

function checked(sql: string) {
  const parsed: unknown = parser.parse(sql);
  if (!Value.Check(Statement, parsed)) {
    throw refused("Submit a single query.");
  }
  const { Query: query } = parsed[0];
  const tables = new Set<string>();
  checkTree(query, tables);
  // A CTE is read by its bare name, and is the query's own, not one of the warehouse's tables.
  const ctes = cteNames(query);
  return { query, tables: [...tables].filter((table) => !ctes.has(table.toUpperCase())) };
}

/** Parse before formatting, then check exactly the SQL we will embed. */
export async function snowflakeSelect(
  sql: string,
): Promise<{ select: string; order: string; tables: string[] }> {
  await init();
  try {
    if (sql.includes("\\") || sql.includes("\0")) {
      throw refused("Leave out backslashes and NUL characters.");
    }
    checked(sql);
    const select = format(sql, "snowflake");
    // Cube interprets braces. Backslash escapes can change where a string ends
    // across parsers. The formatted query needs neither comments nor delimiters.
    if (/[{}]/u.test(select)) {
      throw refused("Leave out braces.");
    }
    const { query, tables } = checked(select);
    return { select, order: snowflakeOrder(query.body, query.order_by), tables };
  } catch (error) {
    if (error instanceof CommandError) {
      throw error;
    }
    if (error instanceof ParserError || error instanceof RangeError) {
      throw refused("Check the Snowflake syntax.");
    }
    throw error;
  }
}
