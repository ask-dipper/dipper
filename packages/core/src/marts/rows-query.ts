// Structured query builder for mart.rows: validates columns, filters, ordering, and group_by
// against the warehouse table's schema and produces safe SQL for the temporary read-only Cube.
import Type, { type Static } from "typebox";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { MOST_TEXT, RAW_LOOK_CUBE, runRawLook, type FoundTable } from "../sources/raw-read.ts";

const MartFilterOperator = Type.Enum([
  "equals",
  "notEquals",
  "contains",
  "notContains",
  "startsWith",
  "notStartsWith",
  "endsWith",
  "notEndsWith",
  "gt",
  "gte",
  "lt",
  "lte",
  "set",
  "notSet",
  "inDateRange",
  "notInDateRange",
  "beforeDate",
  "beforeOrOnDate",
  "afterDate",
  "afterOrOnDate",
]);
type MartFilterOperator = Static<typeof MartFilterOperator>;

const FilterValue = Type.Union([Type.String(), Type.Number(), Type.Boolean()]);
type FilterValue = Static<typeof FilterValue>;

export const MartFilter = Type.Object(
  {
    column: Type.String({ minLength: 1, description: "Column name in the model." }),
    operator: MartFilterOperator,
    values: Type.Optional(
      Type.Array(FilterValue, {
        maxItems: 50,
        description: "Filter values. Omit for set and notSet.",
      }),
    ),
  },
  { additionalProperties: false },
);
export type MartFilter = Static<typeof MartFilter>;

export const MartOrder = Type.Object(
  {
    column: Type.String({
      minLength: 1,
      description: "Column to order by, or 'count' when group_by is set.",
    }),
    direction: Type.Optional(
      Type.Enum(["asc", "desc"], {
        description: "Sort direction. Defaults to asc (desc for count).",
      }),
    ),
  },
  { additionalProperties: false },
);
export type MartOrder = Static<typeof MartOrder>;

export interface MartRowsQuery {
  readonly rows: number;
  readonly longest?: number | undefined;
  readonly columns?: readonly string[] | undefined;
  readonly where?: readonly MartFilter[] | undefined;
  readonly order?: MartOrder | undefined;
  readonly groupBy?: readonly string[] | undefined;
  readonly count?: boolean | undefined;
}

const NUMERIC_TYPE = /INT|DEC|NUM|FLOAT|DOUBLE|REAL|FIXED/iu;
const BOOL_TYPE = /BOOL/iu;
const COUNT_ALIAS = "__dipper_row_count";

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const readable = (column: string): boolean => !/[{}]/u.test(column);
const escapedText = (value: string): string => `'${value.replaceAll("'", "''")}'`;

function resolveColumn(table: FoundTable, asked: string): { name: string; type: string } {
  const lower = asked.toLowerCase();
  const entry = Object.entries(table.columns).find(([name]) => name.toLowerCase() === lower);
  if (entry === undefined) {
    throw new CommandError("invalid_input", `Table ${table.name} has no column ${asked}.`);
  }
  const [name, type] = entry;
  if (!readable(name)) {
    throw new CommandError("invalid_input", `Column ${name} can't be read by mart.rows.`);
  }
  return { name, type };
}

function numericLiteral(value: FilterValue, column: string): string {
  const num = typeof value === "number" ? value : Number(value);
  if (typeof value === "boolean" || !Number.isFinite(num) || String(value).trim() === "") {
    throw new CommandError(
      "invalid_input",
      `Filter on numeric column ${column} needs a number, got ${JSON.stringify(value)}.`,
    );
  }
  return String(num);
}

function booleanLiteral(value: FilterValue, column: string): string {
  if (value === true || value === "true") {
    return "TRUE";
  }
  if (value === false || value === "false") {
    return "FALSE";
  }
  throw new CommandError(
    "invalid_input",
    `Filter on boolean column ${column} needs true or false, got ${JSON.stringify(value)}.`,
  );
}

function sqlLiteral(value: FilterValue, column: string, type: string): string {
  if (NUMERIC_TYPE.test(type)) {
    return numericLiteral(value, column);
  }
  if (BOOL_TYPE.test(type)) {
    return booleanLiteral(value, column);
  }
  return escapedText(String(value));
}

function requireCount(
  op: MartFilterOperator,
  values: readonly FilterValue[] | undefined,
  min: number,
  max?: number,
): readonly FilterValue[] {
  const list = values ?? [];
  if (list.length < min || (max !== undefined && list.length > max)) {
    const want = max === min ? String(min) : `at least ${String(min)}`;
    throw new CommandError("invalid_input", `Filter operator ${op} requires ${want} value(s).`);
  }
  return list;
}

const COMPARE_OPS: Readonly<Record<string, string>> = {
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  beforeDate: "<",
  beforeOrOnDate: "<=",
  afterDate: ">",
  afterOrOnDate: ">=",
};

function likeClause(col: string, op: MartFilterOperator, values: readonly FilterValue[]): string {
  const negated = op.startsWith("not");
  const parts = values.map((val) => {
    const raw = String(val).replaceAll("'", "''");
    const pattern =
      op.includes("Starts") || op.includes("starts")
        ? `${raw}%`
        : op.includes("Ends") || op.includes("ends")
          ? `%${raw}`
          : `%${raw}%`;
    return `lower(cast(${col} as varchar)) ${negated ? "not like" : "like"} lower('${pattern}')`;
  });
  return `(${parts.join(negated ? " and " : " or ")})`;
}

function dateRangeClause(
  col: string,
  op: "inDateRange" | "notInDateRange",
  values: readonly FilterValue[] | undefined,
): string {
  const [from = "", to = ""] = requireCount(op, values, 2, 2);
  const lo = escapedText(String(from));
  const hi = escapedText(String(to));
  return op === "inDateRange"
    ? `(${col} >= ${lo} and ${col} <= ${hi})`
    : `(${col} < ${lo} or ${col} > ${hi})`;
}

function setClause(
  col: string,
  op: "set" | "notSet",
  values: readonly FilterValue[] | undefined,
): string {
  if ((values?.length ?? 0) > 0) {
    throw new CommandError("invalid_input", `Filter operator ${op} takes no values.`);
  }
  return op === "set" ? `${col} is not null` : `${col} is null`;
}

function filterToSql(table: FoundTable, filter: MartFilter): string {
  const { name, type } = resolveColumn(table, filter.column);
  const col = quoted(name);
  const { operator: op, values } = filter;

  if (op === "set" || op === "notSet") {
    return setClause(col, op, values);
  }
  if (op === "equals" || op === "notEquals") {
    const list = requireCount(op, values, 1).map((v) => sqlLiteral(v, name, type));
    return `${col} ${op === "equals" ? "in" : "not in"} (${list.join(", ")})`;
  }
  if (op === "inDateRange" || op === "notInDateRange") {
    return dateRangeClause(col, op, values);
  }
  const cmp = COMPARE_OPS[op];
  if (cmp !== undefined) {
    const [one = ""] = requireCount(op, values, 1, 1);
    return `${col} ${cmp} ${sqlLiteral(one, name, type)}`;
  }
  return likeClause(col, op, requireCount(op, values, 1));
}

function whereSql(table: FoundTable, where: readonly MartFilter[] | undefined): string {
  if (where === undefined || where.length === 0) {
    return "";
  }
  return ` where ${where.map((filter) => filterToSql(table, filter)).join(" and ")}`;
}

const cut = (value: unknown, longest: number): unknown =>
  typeof value === "string" && value.length > longest ? `${value.slice(0, longest)}…` : value;

export interface BuiltMartQuery {
  readonly sql: string;
  readonly dimensions: readonly Readonly<Record<string, string>>[];
  readonly columns: Record<string, string>;
  readonly mapRow: (row: Readonly<Record<string, unknown>>) => Record<string, unknown>;
}

function groupedOrderSql(
  groupCols: readonly { name: string; type: string }[],
  includeCount: boolean,
  order: MartOrder | undefined,
): string {
  if (order === undefined) {
    return includeCount ? ` order by ${quoted(COUNT_ALIAS)} desc` : "";
  }
  if (includeCount && order.column.toLowerCase() === "count") {
    return ` order by ${quoted(COUNT_ALIAS)} ${order.direction ?? "desc"}`;
  }
  const matched = groupCols.find(({ name }) => name.toLowerCase() === order.column.toLowerCase());
  if (matched === undefined) {
    throw new CommandError(
      "invalid_input",
      `order.column must be one of the group_by columns${includeCount ? " or count" : ""}.`,
    );
  }
  return ` order by ${quoted(matched.name)} ${order.direction ?? "asc"}`;
}

function buildGrouped(table: FoundTable, asked: MartRowsQuery): BuiltMartQuery {
  const groupCols = (asked.groupBy ?? []).map((col) => resolveColumn(table, col));
  const includeCount = asked.count ?? true;
  const longest = asked.longest ?? MOST_TEXT;
  const from = [table.catalog, table.schema, table.name].map(quoted).join(".");
  const selectParts = [
    ...groupCols.map(({ name }) => quoted(name)),
    ...(includeCount ? [`count(*) as ${quoted(COUNT_ALIAS)}`] : []),
  ];
  const groupSql = groupCols.map(({ name }) => quoted(name)).join(", ");
  const orderSql = groupedOrderSql(groupCols, includeCount, asked.order);

  const sql = `select ${selectParts.join(", ")} from ${from}${whereSql(table, asked.where)} group by ${groupSql}${orderSql} limit ${String(asked.rows)}`;
  const mapped = groupCols.map(({ name }, index) => ({
    column: name,
    member: `c${String(index)}`,
  }));
  const dimensions: Record<string, string>[] = mapped.map(({ column, member }) => ({
    name: member,
    sql: `left(cast(${quoted(column)} as varchar), ${String(longest + 1)})`,
    type: "string",
  }));
  if (includeCount) {
    dimensions.push({ name: "row_count", sql: quoted(COUNT_ALIAS), type: "number" });
  }
  const columns: Record<string, string> = Object.fromEntries([
    ...groupCols.map(({ name, type }) => [name, type] as const),
    ...(includeCount ? [["count", "BIGINT"] as const] : []),
  ]);
  const mapRow = (row: Readonly<Record<string, unknown>>): Record<string, unknown> => {
    const out: Record<string, unknown> = Object.fromEntries(
      mapped.map(({ column, member }) => [
        column,
        cut(row[`${RAW_LOOK_CUBE}.${member}`] ?? null, longest),
      ]),
    );
    if (includeCount) {
      const raw = row[`${RAW_LOOK_CUBE}.row_count`];
      out["count"] = raw === undefined || raw === null ? null : Number(raw);
    }
    return out;
  };
  return { sql, dimensions, columns, mapRow };
}

function buildPlain(table: FoundTable, asked: MartRowsQuery): BuiltMartQuery {
  const longest = asked.longest ?? MOST_TEXT;
  const selected =
    asked.columns !== undefined
      ? asked.columns.map((col) => resolveColumn(table, col))
      : Object.entries(table.columns)
          .filter(([name]) => readable(name))
          .map(([name, type]) => ({ name, type }));

  const from = [table.catalog, table.schema, table.name].map(quoted).join(".");
  const selectSql =
    asked.columns !== undefined ? selected.map(({ name }) => quoted(name)).join(", ") : "*";
  let orderSql = "";
  if (asked.order !== undefined) {
    const orderCol = resolveColumn(table, asked.order.column);
    orderSql = ` order by ${quoted(orderCol.name)} ${asked.order.direction ?? "asc"}`;
  }
  const sql = `select ${selectSql} from ${from}${whereSql(table, asked.where)}${orderSql} limit ${String(asked.rows)}`;
  const mapped = selected.map(({ name }, index) => ({ column: name, member: `c${String(index)}` }));
  const dimensions = mapped.map(({ column, member }) => ({
    name: member,
    sql: `left(cast(${quoted(column)} as varchar), ${String(longest + 1)})`,
    type: "string",
  }));
  const columns: Record<string, string> = Object.fromEntries(
    selected.map(({ name, type }) => [name, type]),
  );
  const mapRow = (row: Readonly<Record<string, unknown>>): Record<string, unknown> =>
    Object.fromEntries(
      mapped.map(({ column, member }) => [
        column,
        cut(row[`${RAW_LOOK_CUBE}.${member}`] ?? null, longest),
      ]),
    );
  return { sql, dimensions, columns, mapRow };
}

export function buildMartRowsQuery(table: FoundTable, asked: MartRowsQuery): BuiltMartQuery {
  if (asked.groupBy !== undefined && asked.columns !== undefined) {
    throw new CommandError("invalid_input", "Use group_by or columns, not both.");
  }
  if (asked.count !== undefined && asked.groupBy === undefined) {
    throw new CommandError("invalid_input", "count requires group_by.");
  }
  return asked.groupBy !== undefined ? buildGrouped(table, asked) : buildPlain(table, asked);
}

export async function runMartRowsQuery(
  context: Context,
  table: FoundTable,
  asked: MartRowsQuery,
): Promise<{ columns: Record<string, string>; rows: Record<string, unknown>[] }> {
  const built = buildMartRowsQuery(table, asked);
  if (built.dimensions.length === 0) {
    return { columns: built.columns, rows: [] };
  }
  const found = await runRawLook(context, built.sql, built.dimensions, asked.rows);
  return {
    columns: built.columns,
    rows: found.rows.map(built.mapRow),
  };
}
