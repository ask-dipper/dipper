// Checks a cube's lookups against the dbt project (docs/cube-conventions.md#lookups-added-from-dipper):
// each lookup is another mart, joined on columns dbt describes, of the same type where dbt types
// both, that tell the lookup's rows apart, so no row of the cube is counted twice. Where dbt
// doesn't test that, Cube counts it first. Nothing is written here.
import { Document } from "yaml";
import type { Warehouse } from "../cube/client.ts";
import { invalidInput } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import { checkColumns } from "./join.ts";
import { keySql, testsKey } from "./key-sql.ts";
import { aliasOf, type LookupAsk, type StoredLookup } from "../model/lookups.ts";
import { columnOf, findMart } from "./members.ts";
import { tableOf, type KnownTables } from "../marts/table.ts";

/** A draft cube on a lookup mart that counts its rows and its key's values, for Cube to compare. */
export interface LookupCount extends DraftFile {
  readonly mart: string;
  readonly columns: readonly string[];
  readonly rows: string;
  readonly keys: string;
}

export interface LookupPlan {
  /** Each lookup as the cube's meta holds it. */
  readonly lookups: StoredLookup[];
  /** The lookups whose key dbt doesn't test, for Cube to count. */
  readonly counts: LookupCount[];
  readonly warnings: string[];
}

/** What the lookups are checked against. */
export interface LookupBase {
  /** The cube's own mart. */
  readonly mart: Mart;
  readonly marts: readonly Mart[];
  readonly known: KnownTables;
  /** The cube's lookups now, whose tables stay as they are. */
  readonly was: readonly StoredLookup[];
  readonly warehouse: Warehouse | undefined;
}

const lower = (name: string): string => name.toLowerCase();

/**
 * Throws when the lookup's alias is base, the cube's own mart's name, or one already used: a mart
 * looked up twice, or the cube's own mart, needs an alias of its own each time.
 */
function mustBeOther(ask: LookupAsk, base: Mart, seen: readonly string[]): void {
  const as = ask.alias ?? ask.mart;
  if (as === base.name || as === "base") {
    throw invalidInput(
      ask.alias === undefined
        ? `A cube on ${base.name} looks it up only under an alias of its own, such as parent_${base.name}.`
        : `${as} names the cube's own mart in its SQL. Give the lookup another alias.`,
    );
  }
  if (seen.includes(as)) {
    throw invalidInput(
      `${as} is looked up twice. Give each lookup of ${ask.mart} an alias of its own, such as billing_${ask.mart} and shipping_${ask.mart}.`,
    );
  }
}

/** Spellings of one type that warehouses and dbt projects use for the same thing. */
const SAME_TYPE: Readonly<Record<string, string>> = {
  text: "varchar",
  string: "varchar",
  "character varying": "varchar",
  char: "varchar",
  character: "varchar",
  nvarchar: "varchar",
  int: "integer",
  int4: "integer",
  signed: "integer",
  int8: "bigint",
  long: "bigint",
  int2: "smallint",
  short: "smallint",
  float8: "double",
  "double precision": "double",
  float4: "real",
  float: "real",
  bool: "boolean",
  logical: "boolean",
  datetime: "timestamp",
  "timestamp without time zone": "timestamp",
  timestamp_ntz: "timestamp",
  "timestamp with time zone": "timestamptz",
  timestamp_tz: "timestamptz",
  numeric: "decimal",
  number: "decimal",
};

/** A type as one spelling, so varchar and text, or int and integer, read alike. */
export function typeKey(type: string): string {
  const spaced = lower(type)
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*([(),])\s*/g, "$1");
  const [, name = spaced, size = ""] = /^([a-z_ ]+?)(\(.*\))?$/.exec(spaced) ?? [];
  const same = SAME_TYPE[name.trim()] ?? name.trim();
  // A length on text never stops two values matching.
  return same === "varchar" ? same : `${same}${size}`;
}

/** The mart a pair's column is read from: the cube's own, or an earlier lookup's. */
function fromOf(
  from: string | undefined,
  base: Mart,
  earlier: readonly { alias: string; mart: Mart }[],
): Mart {
  if (from === undefined) {
    return base;
  }
  const found = earlier.find(({ alias }) => alias === from);
  if (found === undefined) {
    throw invalidInput(
      `from names ${from}, which isn't a lookup before this one. A chained lookup comes after the lookup it is joined from.`,
    );
  }
  return found.mart;
}

/** Throws when dbt types a pair's columns differently, which could match values wrongly. */
function mustMatchTypes(ask: LookupAsk, froms: readonly Mart[], lookup: Mart): void {
  ask.on.forEach(({ column, to_column: to }, index) => {
    const base = froms[index] ?? lookup;
    const from = columnOf(base, column).type;
    const into = columnOf(lookup, to).type;
    if (from !== undefined && into !== undefined && typeKey(from) !== typeKey(into)) {
      throw invalidInput(
        `${base.name}.${column} is ${from} and ${lookup.name}.${to} is ${into} in dbt. A lookup's column pairs must have the same type. Make the types match in dbt first.`,
      );
    }
  });
}

/** The lookup's columns the cube reads: those asked for, or every one dbt describes but the keys. */
function pickedOf(ask: LookupAsk, lookup: Mart): StoredLookup["columns"] {
  const keys = new Set(ask.on.map(({ to_column: to }) => to));
  const asked: readonly { column: string; as?: string | undefined }[] =
    ask.columns ??
    lookup.columns.filter(({ name }) => !keys.has(name)).map(({ name }) => ({ column: name }));
  if (asked.length === 0) {
    throw invalidInput(
      `dbt describes no column of ${lookup.name} beyond the ones it is looked up on. Describe them in dbt first.`,
    );
  }
  return asked.map(({ column, as }) => {
    columnOf(lookup, column);
    return as === undefined || as === column ? { column } : { column, as };
  });
}

/** Throws when a lookup column would take a name the cube already reads. */
function mustBeNew(lookup: StoredLookup, taken: Map<string, string>): void {
  for (const { column, as } of lookup.columns) {
    const name = as ?? column;
    const owner = taken.get(lower(name));
    if (owner !== undefined) {
      throw invalidInput(
        `${aliasOf(lookup)}.${column} would be read as ${name}, which ${owner} already has. Name it with as, such as ${aliasOf(lookup)}_${column}.`,
      );
    }
    taken.set(lower(name), `${aliasOf(lookup)}'s ${column}`);
  }
}

/** The draft Cube counts the lookup's rows with a key and the key's values from. */
function countOf(lookup: StoredLookup, warehouse: Warehouse | undefined): LookupCount {
  const name = `dipper_lookup_${aliasOf(lookup)}`;
  const columns = lookup.on.map(({ to_column: to }) => to);
  const filled = columns.map((column) => `${column} IS NOT NULL`).join(" AND ");
  const measures = [
    { name: "dipper_rows", type: "count", filters: [{ sql: filled }] },
    { name: "dipper_keys", type: "count_distinct", sql: keySql(columns, warehouse) },
  ];
  const doc = new Document({ cubes: [{ name, sql_table: lookup.table, measures }] });
  return {
    file: `model/cubes/${name}.yml`,
    text: doc.toString(),
    mart: lookup.mart,
    columns,
    rows: `${name}.dipper_rows`,
    keys: `${name}.dipper_keys`,
  };
}

/** Whether dbt tests the lookup's key columns as unique and never empty. */
function isTested(lookup: StoredLookup, mart: Mart): boolean {
  return testsKey(
    mart,
    lookup.on.map(({ to_column: to }) => to),
  );
}

/** One lookup, checked, as the cube's meta will hold it. */
function lookupOf(
  ask: LookupAsk,
  base: LookupBase,
  earlier: readonly { alias: string; mart: Mart }[],
): StoredLookup {
  const lookup = findMart(base.marts, ask.mart);
  const froms = ask.on.map(({ from }) => fromOf(from, base.mart, earlier));
  ask.on.forEach(({ column }, index) => {
    checkColumns(froms[index] ?? base.mart, [column]);
  });
  checkColumns(
    lookup,
    ask.on.map(({ to_column: to }) => to),
  );
  mustMatchTypes(ask, froms, lookup);
  const alias = ask.alias ?? ask.mart;
  const kept = base.was.find((each) => aliasOf(each) === alias)?.table;
  const table =
    ask.table === undefined && kept !== undefined
      ? kept
      : tableOf(base.known, {
          mart: ask.mart,
          ...(ask.table === undefined ? {} : { table: ask.table }),
        });
  return {
    mart: ask.mart,
    ...(ask.alias === undefined ? {} : { alias: ask.alias }),
    table,
    on: ask.on.map(({ column, to_column, from }) => ({
      column,
      to_column,
      ...(from === undefined ? {} : { from }),
    })),
    columns: pickedOf(ask, lookup),
  };
}

/** The lookups, checked. Throws when one can't be made as asked. */
export function planLookups(asks: readonly LookupAsk[], base: LookupBase): LookupPlan {
  const taken = new Map(base.mart.columns.map(({ name }) => [lower(name), base.mart.name]));
  const lookups: StoredLookup[] = [];
  for (const ask of asks) {
    mustBeOther(ask, base.mart, lookups.map(aliasOf));
    const earlier = lookups.map((each) => ({
      alias: aliasOf(each),
      mart: findMart(base.marts, each.mart),
    }));
    const lookup = lookupOf(ask, base, earlier);
    mustBeNew(lookup, taken);
    lookups.push(lookup);
  }
  const untested = lookups.filter((lookup) => !isTested(lookup, findMart(base.marts, lookup.mart)));
  return {
    lookups,
    counts: untested.map((lookup) => countOf(lookup, base.warehouse)),
    warnings: [
      ...lookups.map(
        (lookup) =>
          `${aliasOf(lookup)} is looked up with a LEFT JOIN: a row of ${base.mart.name} with no match in ${lookup.mart} stays in every total, with its columns empty.`,
      ),
      ...untested.map(
        ({ mart, on }) =>
          `dbt doesn't test ${on.map(({ to_column: to }) => `${mart}.${to}`).join(" and ")} as unique and never empty, so Cube counts it before the cube is written. A lookup that repeats would count rows more than once.`,
      ),
    ],
  };
}

/** Why a lookup Cube counted can't be made: its key repeats, so rows would count twice. */
export function repeatsOf(count: LookupCount, counted: { rows: number; keys: number }): string {
  return `${count.columns.join(" and ")} of ${count.mart} isn't different on every row: its ${String(counted.rows)} rows with a key hold ${String(counted.keys)} values. Looking it up would count rows more than once and inflate every sum, so nothing was written. Look it up on columns that tell ${count.mart}'s rows apart.`;
}
