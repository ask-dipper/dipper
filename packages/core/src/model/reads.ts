// What a cube reads: its dbt mart and, for a cube with lookups, the other marts joined to it
// (docs/cube-conventions.md#lookups-added-from-dipper). The rest of Dipper learns a cube's columns
// here, so a column a lookup brings reads like one of the mart's own.
import { invalidInput } from "../errors.ts";
import { warehouseTables, warehouseMarts, optionalMarts } from "./warehouse.ts";
import type { Mart, MartColumn } from "../marts/dbt.ts";
import type { Located, ModelCube } from "./model.ts";
import type { Peer } from "./visibility.ts";
import { declaredMartOf, lookupsIn, nameOfPicked, type StoredLookup } from "./lookups.ts";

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

/** The cubes whose table, SQL, meta, or lookups name the mart, as in lake.marts.fct_orders. */
export function cubesOn(model: readonly Located[], mart: string): ModelCube[] {
  return model
    .map(({ cube }) => cube)
    .filter(
      (cube) =>
        (lookupsIn(cube)?.lookups ?? []).some((lookup) => lookup.mart === mart) ||
        declaredMartOf(cube) === mart ||
        `${cube.sql_table ?? ""} ${cube.sql ?? ""}`
          .toLowerCase()
          .split(/[^a-z0-9_]+/)
          .includes(mart.toLowerCase()),
    );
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
export function readingOf(cube: ModelCube): Reading | undefined {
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

/** The name a cube reads a mart's column by. A cube on the mart reads it by its own name. */
function nameIn(cube: ModelCube, mart: string, column: string): string | undefined {
  const reads = lookupsIn(cube);
  if (reads === undefined || reads.mart === mart) {
    return column;
  }
  const picked = reads.lookups
    .find((lookup) => lookup.mart === mart)
    ?.columns.find((each) => each.column === column);
  return picked && nameOfPicked(picked);
}

/**
 * The other cubes on any mart the cube reads, each with the name it reads each of the cube's
 * columns by, where it reads that column at all.
 */
export function peersOf(model: readonly Located[], reading: Reading): Peer[] {
  const marts = [reading.mart, ...reading.lookups.map(({ mart }) => mart)];
  const on = new Map(marts.map((mart) => [mart, cubesOn(model, mart).map(({ name }) => name)]));
  const cubes = [...new Map(marts.flatMap((mart) => cubesOn(model, mart)).map((c) => [c.name, c]))];
  return cubes
    .filter(([name]) => name !== reading.name)
    .map(([name, cube]) => ({
      cube,
      nameOf: (column: string): string | undefined => {
        const from = originOf(reading, column);
        return on.get(from.mart)?.includes(name) === true
          ? nameIn(cube, from.mart, from.column)
          : undefined;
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
