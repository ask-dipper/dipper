// Warehouse columns are approved individually, not inferred from a sample or SELECT *.
import type { Context } from "../command.ts";
import { invalidInput } from "../errors.ts";
import { peersFlag, peersShow, type Peer } from "../model/visibility.ts";
import { relationMart, type Relation } from "../model/warehouse.ts";
import { readExpression } from "../metrics/expression.ts";
import { describeTable, snowflake, type CatalogColumn } from "../warehouse/catalog.ts";
import { checkSelect } from "../warehouse/select.ts";
import { snowflakeSelect } from "../warehouse/snowflake-select.ts";
import type { Mart } from "../marts/dbt.ts";
import type { CubeDraft } from "./draft.ts";
import type { WarehouseInput } from "../model/warehouse-input.ts";

function reviewed(input: WarehouseInput, live: CatalogColumn[]) {
  const names = new Set<string>();
  return input.columns.map(({ name, type, pii, description }) => {
    const column = live.find((each) => each.name === name);
    if (column === undefined || column.type !== type) {
      throw invalidInput(
        `Column ${name} is missing or its type changed. Review warehouse.catalog again.`,
      );
    }
    if (names.has(name)) {
      throw invalidInput(`Review ${name} only once.`);
    }
    names.add(name);
    return { name, type, pii, ...(description === undefined ? {} : { description }) };
  });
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

async function sourceSql(context: Context, table: string, input: WarehouseInput) {
  const names = input.columns.map(({ name }) => name);
  const { expressions = {}, where } = input;
  for (const [name, sql] of Object.entries(expressions)) {
    if (!names.includes(name)) {
      throw invalidInput(`Review ${name} before transforming it.`);
    }
    await checkedExpression(context, sql, [name]);
  }
  if (where !== undefined) {
    await checkedExpression(
      context,
      where,
      input.columns.filter((column) => !column.pii).map((column) => column.name),
    );
  }
  const select = names.map((name) =>
    Object.hasOwn(expressions, name) ? `(${expressions[name] ?? name}) AS ${name}` : name,
  );
  const sql = `SELECT ${select.join(", ")} FROM ${table}${where === undefined ? "" : ` WHERE ${where}`}`;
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
    const checked = reviewed({ columns }, await describeTable(context, table));
    await sourceSql(context, table, { columns });
    lookups.push({ table, columns: checked });
  }
  return lookups;
}

export async function warehousePlan(
  context: Context,
  draft: CubeDraft,
  input: WarehouseInput,
  file: string,
): Promise<{ marts: Mart[]; metadata: Relation & { lookups: Relation[] }; sql?: string }> {
  const table = draft.table;
  if (draft.primary_key === undefined) {
    throw invalidInput("Name the warehouse key with primary_key so Cube can count it.");
  }
  if (table === undefined || table.split(".").at(-1) !== draft.mart) {
    throw invalidInput("Give table as database.schema.table, ending with the lowercase mart name.");
  }
  const columns = reviewed(input, await describeTable(context, table));
  const sql = await sourceSql(context, table, input);
  const transformed = input.expressions !== undefined || input.where !== undefined;
  const lookups = await lookupRelations(context, draft, input);
  const metadata = { table, columns, lookups };
  const marts = [metadata, ...lookups].map((relation) => relationMart(relation, file));
  return { marts, metadata, ...(transformed || (draft.lookups?.length ?? 0) > 0 ? { sql } : {}) };
}

/** A source filter changes even a simple row count for every audience. */
export async function checkFilter(
  context: Context,
  draft: CubeDraft,
  peers: Peer[],
): Promise<void> {
  const filter = draft.warehouse?.where;
  if (filter === undefined) {
    return;
  }
  const { columns } = await readExpression(
    filter,
    "warehouse filter",
    "dimension",
    context.cube.warehouse,
  );
  for (const column of columns) {
    if (
      peersFlag(peers, column) ||
      draft.groups.some((group) => !peersShow(peers, group, column))
    ) {
      throw invalidInput(`The warehouse filter reads restricted column ${column}.`);
    }
  }
}
