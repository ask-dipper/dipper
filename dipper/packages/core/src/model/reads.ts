// What a cube reads: its dbt mart and, for a cube with lookups, the other marts joined to it
// (docs/cube-conventions.md#lookups-added-from-dipper). The rest of Dipper learns a cube's columns
// here, so a column a lookup brings reads like one of the mart's own.
import { invalidInput } from "../errors.ts";
import { warehouseTables, warehouseMarts, optionalMarts } from "./warehouse.ts";
import type { Mart, MartColumn } from "../marts/dbt.ts";
import type { Located, ModelCube } from "./model.ts";
import type { Peer } from "./visibility.ts";
import { declaredMartOf, lookupsIn, nameOfPicked, type StoredLookup } from "./lookups.ts";
import { martWords } from "./mart-words.ts";

/**
 * The dbt mart a cube is on: by its table, its lookups' meta, or the meta.mart that SQL written by
 * hand names. None for SQL of its own that names no mart.
 */
export const martNameOf = (cube: ModelCube): string | undefined =>
  cube.sql_table?.split(".").at(-1) ?? lookupsIn(cube)?.mart ?? declaredMartOf(cube);

/** Why Dipper can't read the columns of a cube with SQL of its own that names no mart. */
export const unnamedMart = (cube: string): string =>
  `The ${cube} cube reads SQL of its own, so Dipper can't tell what columns it has. Name the dbt mart whose columns its SQL returns with cube.change and mart first.`;

/** The tables a cube reads, its own first: its table, or its mart's and its lookups'. */
export function tablesOf(cube: ModelCube): string[] {
  const reads = lookupsIn(cube);
  if (reads === undefined) {
    return cube.sql_table !== undefined ? [cube.sql_table] : warehouseTables(cube);
  }
  return [reads.table, ...reads.lookups.map(({ table }) => table)].filter((table) => table !== "");
}

/** The names looked for in a cube's SQL so far, and those it has as a word, all lowercased. */
interface Scan {
  readonly asked: ReadonlySet<string>;
  readonly found: ReadonlySet<string>;
}

// A cube can hold megabytes of SQL, so look through it once for each name, not once a request.
const scans = new WeakMap<ModelCube, Scan>();

/** Past this many names, keep only the ones asked for last. */
const MAX_ASKED = 10_000;

/** Which lowercased names a cube's table and SQL have, perhaps with others asked for before. */
function namesFound(cube: ModelCube, names: readonly string[]): ReadonlySet<string> {
  const last = scans.get(cube);
  if (last !== undefined && names.every((name) => last.asked.has(name))) {
    return last.found;
  }
  // Look for the earlier names again too, so callers with different lists don't take turns.
  const both = new Set([...names, ...(last?.asked ?? [])]);
  const asked = both.size > MAX_ASKED ? new Set(names) : both;
  const words = martWords([...asked])(`${cube.sql_table ?? ""} ${cube.sql ?? ""}`);
  const found = new Set(words.filter((word) => asked.has(word)));
  // Only a frozen cube, as each one from readModel is, can't get other SQL later.
  if (Object.isFrozen(cube)) {
    scans.set(cube, { asked, found });
  }
  return found;
}

/** Metadata and lookup names are exact. SQL words match every spelling
 * in the catalog, including when the catalog itself differs only in case. */
function matchesIn(cube: ModelCube, names: ReadonlyMap<string, string[]>): Set<string> {
  const matches = new Set(lookupsIn(cube)?.lookups.map(({ mart }) => mart));
  const declared = declaredMartOf(cube);
  if (declared !== undefined) {
    matches.add(declared);
  }
  for (const word of namesFound(cube, [...names.keys()])) {
    for (const name of names.get(word) ?? []) {
      matches.add(name);
    }
  }
  return matches;
}

/** Match the table and SQL once per cube, even for a list of hundreds of
 * models and a request that comes again. Return each matching cube once in model order. */
export function cubesByMart(
  model: readonly Located[],
  marts: readonly string[],
): ReadonlyMap<string, ModelCube[]> {
  const on = new Map<string, ModelCube[]>();
  for (const name of marts) {
    on.set(name, []);
  }
  if (on.size === 0) {
    return on;
  }
  const names = Map.groupBy(on.keys(), (name) => name.toLowerCase());
  for (const { cube } of model) {
    for (const name of matchesIn(cube, names)) {
      on.get(name)?.push(cube);
    }
  }
  return on;
}

/** The cubes whose table, SQL, meta, or lookups name the mart, as in lake.marts.fct_orders. */
export function cubesOn(model: readonly Located[], mart: string): ModelCube[] {
  return cubesByMart(model, [mart]).get(mart) ?? [];
}

/** A column a cube reads, with the mart and column it comes from. */
interface CubeColumn extends MartColumn {
  readonly from: { readonly mart: string; readonly column: string };
}

/**
 * A cube's columns as one mart: the base mart's, then each lookup's under the name the cube reads
 * it by. A lookup column is never a key, and is empty where a row has no match.
 */
export interface CubeMart extends Mart {
  readonly columns: readonly CubeColumn[];
  readonly lookups: readonly StoredLookup[];
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The base mart with its lookups' columns, as dbt describes each. */
export function withLookups(
  base: Mart,
  lookups: readonly StoredLookup[],
  marts: readonly Mart[],
): CubeMart {
  const looked = lookups.flatMap(({ mart, columns }) => {
    const described = marts.find(({ name }) => name === mart)?.columns ?? [];
    return columns.map((picked): CubeColumn => {
      const {
        name: _name,
        references: _ref,
        ...dbt
      } = described.find(({ name }) => name === picked.column) ?? { name: picked.column };
      return {
        ...dbt,
        name: nameOfPicked(picked),
        unique: false,
        notNull: false,
        from: { mart, column: picked.column },
      };
    });
  });
  const own = base.columns.map((column) => ({
    ...column,
    from: { mart: base.name, column: column.name },
  }));
  return { ...base, columns: [...own, ...looked], lookups };
}

/**
 * The columns a cube reads, as one mart. Undefined for a cube on no mart the dbt project describes,
 * or with SQL of its own that names no mart.
 */
export function columnsOf(cube: ModelCube, marts: readonly Mart[]): CubeMart | undefined {
  const name = martNameOf(cube);
  const [source, ...lookups] = warehouseMarts(cube);
  const base = source ?? marts.find((mart) => mart.name === name);
  return base && withLookups(base, lookupsIn(cube)?.lookups ?? [], [...lookups, ...marts]);
}

/** What a cube reads, for finding the other cubes that read the same columns. */
export interface Reading {
  /** The cube's name, left out of its own peers. */
  readonly name: string;
  readonly mart: string;
  readonly lookups: readonly StoredLookup[];
}

/** What a cube in the model reads. Undefined for SQL of its own that names no mart. */
function readingOf(cube: ModelCube): Reading | undefined {
  const mart = martNameOf(cube);
  return mart === undefined
    ? undefined
    : { name: cube.name, mart, lookups: lookupsIn(cube)?.lookups ?? [] };
}

/** The mart and column a cube reads by this name: a lookup's, or else its own mart's. */
function originOf(reading: Reading, name: string): { mart: string; column: string } {
  for (const { mart, columns } of reading.lookups) {
    const picked = columns.find((each) => same(nameOfPicked(each), name));
    if (picked !== undefined) {
      return { mart, column: picked.column };
    }
  }
  return { mart: reading.mart, column: name };
}

/**
 * The names a cube reads a mart's column by: its own name where the cube is on the mart, and each
 * name a lookup of the mart takes it under. A cube may look one mart up twice, or its own.
 */
function namesIn(cube: ModelCube, mart: string, column: string): string[] {
  const reads = lookupsIn(cube);
  if (reads === undefined) {
    return [column];
  }
  const picked = reads.lookups
    .filter((lookup) => lookup.mart === mart)
    .flatMap(({ columns }) => columns.filter((each) => each.column === column).map(nameOfPicked));
  return reads.mart === mart ? [column, ...picked] : picked;
}

/**
 * The other cubes on any mart the cube reads, each with the names it reads each of the cube's
 * columns by.
 */
export function peersOf(model: readonly Located[], reading: Reading): Peer[] {
  const marts = [reading.mart, ...reading.lookups.map(({ mart }) => mart)];
  const on = cubesByMart(model, marts);
  const cubes = [...new Map(marts.flatMap((mart) => on.get(mart) ?? []).map((c) => [c.name, c]))];
  return cubes
    .filter(([name]) => name !== reading.name)
    .map(([name, cube]) => ({
      cube,
      namesOf: (column: string): readonly string[] => {
        const from = originOf(reading, column);
        return on.get(from.mart)?.some((peer) => peer.name === name) === true
          ? namesIn(cube, from.mart, from.column)
          : [];
      },
    }));
}

/** The other cubes that may govern columns read by this cube. */
export function peersAround(model: readonly Located[], cube: ModelCube): Peer[] {
  const reading = readingOf(cube);
  return reading === undefined ? [] : peersOf(model, reading);
}

/** The columns dbt flags as personal data on the cube's mart or its lookups. */
export async function personalMartColumns(
  repoDir: string,
  cube: ModelCube,
  reads: readonly string[],
): Promise<ReadonlySet<string>> {
  if (martNameOf(cube) === undefined) {
    return new Set();
  }
  const marts = await optionalMarts(repoDir);
  const columns = columnsOf(cube, marts)?.columns ?? [];
  if (warehouseMarts(cube).length > 0) {
    const missing = reads.find((read) => !columns.some((column) => column.name === read));
    if (missing !== undefined) {
      throw invalidInput(`${missing} is not a reviewed warehouse column of ${cube.name}.`);
    }
  }
  return new Set(columns.filter(({ pii }) => pii === true).map(({ name }) => name.toLowerCase()));
}
