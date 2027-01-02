// Changing what a published cube reads (concept/metrics.md#changing-a-cube): the dbt mart behind
// it and its table, or the mart whose columns its SQL written by hand returns, and its key. Every column the cube's members read by name must be the new
// mart's, and Cube counts a key dbt doesn't test there before anything is written.
import type { Context } from "../command.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import { CommandError } from "../errors.ts";
import { optionalMartTables, warehouseTable } from "../model/warehouse.ts";
import type { Mart, MartTables } from "../marts/dbt.ts";
import { FACTS_KEY, recordedFacts } from "../model/column-facts.ts";
import type { Located, ModelCube } from "../model/model.ts";
import { editCube } from "../model/member-edit.ts";
import { withKeyCounts } from "./key-count.ts";
import { changeKey, type KeyCount } from "./key-change.ts";
import { keySql, testsKey } from "./key-sql.ts";
import { lookupsIn } from "../model/lookups.ts";
import { isColumnName } from "../model/names.ts";
import { columnOf, findMart } from "./members.ts";
import { columnsOf, tablesOf, withLookups, type CubeMart } from "../model/reads.ts";
import { tableOf } from "../marts/table.ts";

export interface ReadingAsk {
  readonly primary_key?: string | readonly string[] | undefined;
  readonly mart?: string | undefined;
  readonly table?: string | undefined;
}

export interface ReadingChange {
  readonly text: string;
  /** The cube's table once changed, where the change gives a mart. */
  readonly table?: string;
  readonly keyCount?: KeyCount;
}

/** The mart whose columns a cube's SQL written by hand returns, as asked. It reads no table. */
function handMart(cube: ModelCube, ask: ReadingAsk, marts: readonly Mart[]): { mart: Mart } {
  if (ask.mart === undefined || ask.table !== undefined) {
    throw new CommandError(
      "invalid_input",
      `The ${cube.name} cube reads SQL of its own, not a table, so give it a mart and no table.`,
    );
  }
  return { mart: findMart(marts, ask.mart) };
}

/**
 * The mart the cube reads once changed, and its table, which SQL written by hand has none of.
 * Throws for a cube with lookups.
 */
function newMart(
  { cube }: Located,
  ask: ReadingAsk,
  known: Placing["known"],
): { mart: Mart; table?: string } {
  if (warehouseTable(cube) !== undefined) {
    throw new CommandError(
      "conflict",
      "A warehouse cube must keep its reviewed source. Draft a new cube to use a different table.",
    );
  }
  if (cube.sql !== undefined && lookupsIn(cube) === undefined) {
    return handMart(cube, ask, known.marts);
  }
  if (cube.sql_table === undefined || lookupsIn(cube) !== undefined) {
    throw new CommandError(
      "conflict",
      `The ${cube.name} cube reads SQL or lookups, not one mart by its table, so its mart isn't changed this way. Take its lookups off with cube.change first, or change its SQL with cube.edit.`,
    );
  }
  const mart = findMart(known.marts, ask.mart ?? cube.sql_table.split(".").at(-1) ?? "");
  const others = known.model.filter((each) => each.cube.name !== cube.name);
  const table = tableOf(
    {
      tables: others.flatMap((each) => tablesOf(each.cube)),
      marts: known.marts,
      schemas: known.schemas,
    },
    { mart: mart.name, ...(ask.table === undefined ? {} : { table: ask.table }) },
  );
  return { mart, table };
}

/** Throws when a member reads, by its bare name, a column the mart's YAML lacks. */
function mustRead(cube: ModelCube, mart: Mart): void {
  for (const member of [...(cube.measures ?? []), ...(cube.dimensions ?? [])]) {
    const sql = member.sql ?? "";
    if (isColumnName(sql)) {
      columnOf(mart, sql);
    }
  }
}

/** The count Cube makes of the cube's key as it stands, on a mart that doesn't test it. */
function keptKeyCount(
  located: Located,
  text: string,
  mart: Mart,
  warehouse: Warehouse | undefined,
): KeyCount | undefined {
  const keys = (located.cube.dimensions ?? []).filter(({ primary_key: key }) => key === true);
  if (
    keys.length === 0 ||
    testsKey(
      mart,
      keys.map(({ sql = "" }) => sql),
    )
  ) {
    return undefined;
  }
  const columns = keys.map(({ name }) => name);
  // Each dimension as a member, since its name need not be a column of the table.
  const members = columns.map((name) => `{CUBE.${name}}`);
  return { ...withKeyCounts({ ...located, text }, keySql(members, warehouse)), columns };
}

/**
 * What stays recorded of a cube's columns once it reads another table: only that a column is
 * personal data. A column called safe, unique, or related was reviewed in the old table.
 */
function carriedFacts(cube: ModelCube): { name: string; pii: true }[] | undefined {
  const personal = recordedFacts(cube)
    .filter(({ pii }) => pii)
    .map(({ name }) => ({ name, pii: true as const }));
  return personal.length === 0 ? undefined : personal;
}

/** The cube's file with its mart and table as asked, and the mart it then reads. */
function moved(
  { home, text, known }: Placing,
  ask: ReadingAsk,
): { text: string; table?: string; mart: CubeMart | undefined; keyCount?: KeyCount } {
  if (ask.mart === undefined && ask.table === undefined) {
    return { text, mart: columnsOf(home.cube, known.marts) };
  }
  const reading = newMart(home, ask, known);
  mustRead(home.cube, reading.mart);
  // SQL written by hand stays, and its meta names the mart whose columns it returns.
  const to =
    reading.table === undefined
      ? { own: {}, meta: { mart: reading.mart.name } }
      : { own: { sql_table: reading.table }, meta: { [FACTS_KEY]: carriedFacts(home.cube) } };
  const at = editCube(text, home.cube.name, to);
  const count = keptKeyCount(home, at, reading.mart, known.warehouse);
  return {
    text: at,
    ...(reading.table === undefined ? {} : { table: reading.table }),
    mart: withLookups(reading.mart, [], known.marts),
    ...(count === undefined ? {} : { keyCount: count }),
  };
}

interface Placing {
  readonly home: Located;
  readonly text: string;
  readonly known: MartTables & {
    readonly model: readonly Located[];
    readonly warehouse: Warehouse | undefined;
  };
}

/** The cube's file with its mart, table, and key as asked. Undefined where the change names none. */
export async function planReading(
  context: Context,
  { model, home, text }: { model: readonly Located[]; home: Located; text: string },
  ask: ReadingAsk,
): Promise<ReadingChange | undefined> {
  if (ask.primary_key === undefined && ask.mart === undefined && ask.table === undefined) {
    return undefined;
  }
  const tables = await optionalMartTables(context.repoDir);
  const { mart, ...at } = moved(
    { home, text, known: { model, ...tables, warehouse: context.cube.warehouse } },
    ask,
  );
  if (ask.primary_key === undefined) {
    return at;
  }
  if (mart === undefined) {
    throw new CommandError(
      "conflict",
      `The ${home.cube.name} cube has no reviewed columns, so Dipper can't check a key. Record the key's columns with cube.review first.`,
    );
  }
  const keyed = changeKey({
    file: home.file,
    text: at.text,
    cube: home.cube,
    mart,
    primaryKey: ask.primary_key,
    warehouse: context.cube.warehouse,
  });
  return {
    text: keyed.text,
    ...(at.table === undefined ? {} : { table: at.table }),
    ...(keyed.keyCount === undefined ? {} : { keyCount: keyed.keyCount }),
  };
}
