// Changing what a published cube reads (concept/metrics.md#changing-a-cube): the dbt mart behind
// it and its table, or the mart whose columns its SQL written by hand returns, and its key. Every column the cube's members read by name must be the new
// mart's, and Cube counts a key dbt doesn't test there before anything is written.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readRelations, readSchemas, type Mart } from "../marts/dbt.ts";
import type { Located, ModelCube } from "../model/model.ts";
import { editCube } from "../model/member-edit.ts";
import { addMember } from "../model/write.ts";
import { changeKey, type KeyCount } from "./key-change.ts";
import { testsKey } from "./key-sql.ts";
import { lookupsIn } from "../model/lookups.ts";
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

const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;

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
  known: { model: readonly Located[]; marts: readonly Mart[]; schemas: Map<string, string> },
): { mart: Mart; table?: string } {
  if (cube.sql !== undefined && lookupsIn(cube) === undefined) {
    return handMart(cube, ask, known.marts);
  }
  if (cube.sql_table === undefined || lookupsIn(cube) !== undefined) {
    throw new CommandError(
      "conflict",
      `The ${cube.name} cube reads SQL or lookups, not one mart by its table, so its mart is changed in the client repo. Take its lookups off with cube.change first.`,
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
    if (PLAIN.test(sql)) {
      columnOf(mart, sql);
    }
  }
}

/** The count Cube makes of the cube's key as it stands, on a mart that doesn't test it. */
function keptKeyCount(located: Located, text: string, mart: Mart): KeyCount | undefined {
  const keys = (located.cube.dimensions ?? []).filter(({ primary_key: key }) => key === true);
  const [key] = keys;
  if (key === undefined || (PLAIN.test(key.sql ?? "") && testsKey(mart, [key.sql ?? ""]))) {
    return undefined;
  }
  const place = { cube: located.cube.name, list: "measures" as const };
  return {
    file: located.file,
    text: addMember(addMember(text, place, { name: "dipper_rows", type: "count" }), place, {
      name: "dipper_keys",
      sql: `{CUBE}.${key.name}`,
      type: "count_distinct",
    }),
    rows: `${located.cube.name}.dipper_rows`,
    keys: `${located.cube.name}.dipper_keys`,
    columns: [key.name],
  };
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
      : { own: { sql_table: reading.table }, meta: {} };
  const at = editCube(text, home.cube.name, to);
  const count = keptKeyCount(home, at, reading.mart);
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
  readonly known: {
    model: readonly Located[];
    marts: readonly Mart[];
    schemas: Map<string, string>;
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
  const [marts, schemas] = await Promise.all([
    readRelations(context.repoDir),
    readSchemas(context.repoDir),
  ]);
  const { mart, ...at } = moved({ home, text, known: { model, marts, schemas } }, ask);
  if (ask.primary_key === undefined) {
    return at;
  }
  if (mart === undefined) {
    throw new CommandError(
      "conflict",
      `The ${home.cube.name} cube doesn't read a dbt mart Dipper knows, so its key is changed in the client repo.`,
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
