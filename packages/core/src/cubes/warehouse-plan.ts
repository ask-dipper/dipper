// Warehouse columns are approved individually, not inferred from a sample or SELECT *.
import type { Context } from "../command.ts";
import { invalidInput } from "../errors.ts";
import { peersFlag, peersShow, type Peer } from "../model/visibility.ts";
import { relationMart, type Relation, type WarehouseRoot } from "../model/warehouse.ts";
import { readExpression } from "../metrics/expression.ts";
import { describeTable, snowflake, type CatalogColumn } from "../warehouse/catalog.ts";
import { checkSelect, checkSelectWithTables } from "../warehouse/select.ts";
import { snowflakeSelect } from "../warehouse/snowflake-select.ts";
import type { Mart } from "../marts/dbt.ts";
import type { CubeDraft } from "./draft.ts";
import type { WarehouseInput } from "../model/warehouse-input.ts";

function checkUniqueColumns(input: WarehouseInput): WarehouseInput["columns"] {
  const names = new Set<string>();
  return input.columns.map((column) => {
    if (names.has(column.name)) {
      throw invalidInput(`Review ${column.name} only once.`);
    }
    names.add(column.name);
    const { name, type, pii, description } = column;
    return { name, type, pii, ...(description === undefined ? {} : { description }) };
  });
}

function reviewedColumns(
  input: WarehouseInput,
  live: readonly CatalogColumn[],
): {
  readonly columns: WarehouseInput["columns"];
  readonly source: WarehouseInput["columns"];
} {
  const expressions = input.expressions ?? {};
  const liveByName = new Map(live.map((column) => [column.name, column]));
  const columns = checkUniqueColumns(input);
  const source: WarehouseInput["columns"] = [];
  for (const column of columns) {
    const found = liveByName.get(column.name);
    const computed = Object.hasOwn(expressions, column.name);
    if (computed) {
      if (found !== undefined) {
        source.push(column);
      }
      continue;
    }
    if (found === undefined || found.type !== column.type) {
      throw invalidInput(
        `Column ${column.name} is missing or its type changed. Review warehouse.catalog again.`,
      );
    }
    source.push(column);
  }
  return { columns, source };
}

async function checkedExpression(context: Context, sql: string, allowed: string[]): Promise<void> {
  const { columns, refs } = await readExpression(
    sql,
    "warehouse SQL",
    "dimension",
    context.cube.warehouse,
  );
  if (
    refs.length > 0 ||
    /[{}]|dipper_ref_/iu.test(sql) ||
    columns.some((name) => !allowed.includes(name))
  ) {
    throw invalidInput(`Use only ${allowed.join(", ")} in this warehouse expression.`);
  }
}

async function validateSelect(
  context: Context,
  sql: string,
): Promise<{ readonly select: string; readonly tables: string[] }> {
  if (snowflake(context)) {
    const { select, tables } = await snowflakeSelect(sql);
    return { select, tables };
  }
  return checkSelectWithTables(sql);
}

async function sourceSql(
  context: Context,
  table: string,
  input: WarehouseInput,
  source: WarehouseInput["columns"],
): Promise<string> {
  const expressions = input.expressions ?? {};
  const byName = new Map(input.columns.map((column) => [column.name, column]));
  const allSource = source.map((column) => column.name);
  const nonPiiSource = source.filter((column) => !column.pii).map((column) => column.name);
  for (const [name, expr] of Object.entries(expressions)) {
    const target = byName.get(name);
    if (target === undefined) {
      throw invalidInput(`Review ${name} before transforming it.`);
    }
    await checkedExpression(context, expr, target.pii ? allSource : nonPiiSource);
  }
  if (input.where !== undefined) {
    await checkedExpression(context, input.where, nonPiiSource);
  }
  const select = input.columns.map(({ name }) =>
    Object.hasOwn(expressions, name) ? `(${expressions[name] ?? name}) AS ${name}` : name,
  );
  const sql = `SELECT ${select.join(", ")} FROM ${table}${input.where === undefined ? "" : ` WHERE ${input.where}`}`;
  return snowflake(context) ? (await snowflakeSelect(sql)).select : checkSelect(sql);
}

async function lookupRelations(context: Context, draft: CubeDraft, input: WarehouseInput) {
  const lookups: Relation[] = [];
  for (const [mart, columns] of Object.entries(input.lookup_columns ?? {})) {
    const matches = (draft.lookups ?? []).filter((each) => each.mart === mart);
    const table = matches[0]?.table;
    if (
      table === undefined ||
      matches.some((each) => each.table !== table) ||
      table.split(".").at(-1) !== mart
    ) {
      throw invalidInput(`Name one fully qualified table for lookup ${mart}.`);
    }
    const checked = reviewedColumns({ columns }, await describeTable(context, table));
    await sourceSql(context, table, { columns }, checked.source);
    lookups.push({ table, columns: checked.columns });
  }
  return lookups;
}

async function planSqlCube(
  context: Context,
  draft: CubeDraft,
  input: WarehouseInput,
  rawSql: string,
  file: string,
): Promise<{ marts: Mart[]; metadata: WarehouseRoot; sql: string }> {
  if (input.expressions !== undefined || input.where !== undefined) {
    throw invalidInput("Give either warehouse.sql or expressions/where, not both.");
  }
  const columns = checkUniqueColumns(input);
  const inner = await validateSelect(context, rawSql);
  const projection = columns.map(({ name }) => name).join(", ");
  const wrapped = `SELECT ${projection} FROM (${inner.select}) AS dipper_source`;
  const sql = snowflake(context)
    ? (await snowflakeSelect(wrapped)).select
    : await checkSelect(wrapped);
  const lookups = await lookupRelations(context, draft, input);
  const metadata: WarehouseRoot = {
    ...(draft.table === undefined ? {} : { table: draft.table }),
    tables: inner.tables,
    sql: true,
    columns,
    lookups,
  };
  const marts = [
    relationMart(
      { ...(draft.table === undefined ? {} : { table: draft.table }), name: draft.mart, columns },
      file,
    ),
    ...lookups.map((relation) => relationMart(relation, file)),
  ];
  return { marts, metadata, sql };
}

export async function warehousePlan(
  context: Context,
  draft: CubeDraft,
  input: WarehouseInput,
  file: string,
): Promise<{ marts: Mart[]; metadata: WarehouseRoot; sql?: string }> {
  if (draft.primary_key === undefined) {
    throw invalidInput("Name the warehouse key with primary_key so Cube can count it.");
  }
  if (input.sql !== undefined) {
    return planSqlCube(context, draft, input, input.sql, file);
  }
  const table = draft.table;
  if (table === undefined || table.split(".").at(-1) !== draft.mart) {
    throw invalidInput("Give table as database.schema.table, ending with the lowercase mart name.");
  }
  const checked = reviewedColumns(input, await describeTable(context, table));
  const sql = await sourceSql(context, table, input, checked.source);
  const transformed = input.expressions !== undefined || input.where !== undefined;
  const lookups = await lookupRelations(context, draft, input);
  const metadata: WarehouseRoot = { table, columns: checked.columns, lookups };
  const marts = [
    relationMart({ table, columns: checked.columns }, file),
    ...lookups.map((relation) => relationMart(relation, file)),
  ];
  return { marts, metadata, ...(transformed || (draft.lookups?.length ?? 0) > 0 ? { sql } : {}) };
}

async function assertPeerSafe(
  context: Context,
  expression: string,
  label: string,
  groups: readonly string[],
  peers: readonly Peer[],
): Promise<void> {
  const { columns } = await readExpression(expression, label, "dimension", context.cube.warehouse);
  for (const column of columns) {
    if (peersFlag(peers, column) || groups.some((group) => !peersShow(peers, group, column))) {
      throw invalidInput(`The ${label} reads restricted column ${column}.`);
    }
  }
}

/** A source filter or non-PII expression changes what every audience reads. */
export async function checkFilter(
  context: Context,
  draft: CubeDraft,
  peers: Peer[],
): Promise<void> {
  const warehouse = draft.warehouse;
  if (warehouse === undefined) {
    return;
  }
  if (warehouse.where !== undefined) {
    await assertPeerSafe(context, warehouse.where, "warehouse filter", draft.groups, peers);
  }
  const piiByName = new Map(warehouse.columns.map((column) => [column.name, column.pii]));
  for (const [name, expr] of Object.entries(warehouse.expressions ?? {})) {
    if (piiByName.get(name) !== true) {
      await assertPeerSafe(context, expr, "warehouse expression", draft.groups, peers);
    }
  }
}
