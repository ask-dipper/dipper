// What a cube reads: its dbt mart and, for a cube with lookups, the other marts joined to it
// (docs/cube-conventions.md#lookups-added-from-dipper). The rest of Dipper learns a cube's columns
// here, so a column a lookup brings reads like one of the mart's own.
import { recordedFacts, sameColumn, type ColumnFact, type ReadFacts } from "./column-facts.ts";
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

/** The tables a cube reads, its own first: its table, or its mart's and its lookups'. */
export function tablesOf(cube: ModelCube): string[] {
  const reads = lookupsIn(cube);
  if (reads === undefined) {
    return cube.sql_table !== undefined ? [cube.sql_table] : warehouseTables(cube);
  }
  return [reads.table, ...reads.lookups.map(({ table }) => table)].filter((table) => table !== "");
}

// Large VALUES clauses contain thousands of unrelated words. Match only literal prefixes
// of catalog names, bounding the pattern even for catalogs with many distinct prefixes.
function candidates(asked: ReadonlySet<string>): RegExp {
  const starts = new Set<string>();
  for (const name of asked) {
    if (/^\w+$/u.test(name)) {
      starts.add(name.slice(0, 3));
      if (starts.size > 512) {
        return /\w+/gu;
      }
    }
  }
  return starts.size === 0 ? /\w+/gu : new RegExp(`\\b(?:${[...starts].join("|")})\\w*`, "gu");
}

/** Whole ASCII words after lowercasing, including Unicode that folds to ASCII. */
function martWords(sql: string, asked: ReadonlySet<string>): Set<string> {
  const text = sql.toLowerCase();
  if (text.length < 65_536 || asked.has("")) {
    return new Set(text.split(/\W+/u).filter((word) => asked.has(word)));
  }
  const found = new Set<string>();
  const words = candidates(asked);
  for (let match = words.exec(text); match !== null; match = words.exec(text)) {
    if (asked.has(match[0])) {
      found.add(match[0]);
      if (found.size === asked.size) {
        break;
      }
    }
  }
  return found;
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
  const found = martWords(`${cube.sql_table ?? ""} ${cube.sql ?? ""}`, asked);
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
  /** Set when a person recorded it as different on every row, which Cube counts before each use. */
  readonly recordedUnique?: boolean;
  /** Set on a lookup's column that nobody has described, so it could hold personal data. */
  readonly undescribed?: boolean;
  /** The cube column a person recorded that it points at. */
  readonly relatesTo?: { readonly cube: string; readonly column: string };
}

/**
 * A cube's columns as one mart: the base mart's, then each lookup's under the name the cube reads
 * it by. A lookup column is never a key, and is empty where a row has no match.
 */
export interface CubeMart extends Mart {
  readonly columns: readonly CubeColumn[];
  readonly lookups: readonly StoredLookup[];
  /**
   * Set when only recorded facts say what columns there are, so the cube may read others that
   * nobody has reviewed yet.
   */
  readonly partial?: boolean;
}

/** The base mart with its lookups' columns, as dbt describes each. */
export function withLookups(
  base: Mart,
  lookups: readonly StoredLookup[],
  marts: readonly Mart[],
): CubeMart {
  const looked = lookups.flatMap(({ mart, columns }) => {
    const described = marts.find(({ name }) => name === mart)?.columns ?? [];
    return columns.map((picked): CubeColumn => {
      const found = described.find(({ name }) => name === picked.column);
      const { name: _name, references: _ref, ...dbt } = found ?? { name: picked.column };
      return {
        ...dbt,
        ...(found === undefined ? { undescribed: true } : {}),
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

/** The columns dbt or the cube's own warehouse review describes. */
export function describedColumns(cube: ModelCube, marts: readonly Mart[]): CubeMart | undefined {
  const name = martNameOf(cube);
  const [source, ...lookups] = warehouseMarts(cube);
  const base = source ?? marts.find((mart) => mart.name === name);
  return base && withLookups(base, lookupsIn(cube)?.lookups ?? [], [...lookups, ...marts]);
}

/** A column with what a person recorded of it. A review can add a personal flag, never lift one. */
function reviewedColumn(column: CubeColumn, fact: ColumnFact): CubeColumn {
  const type = column.type ?? fact.type;
  const { undescribed: _undescribed, ...known } = column;
  return {
    ...known,
    ...(type === undefined ? {} : { type }),
    ...(column.pii === true || fact.pii ? { pii: true } : {}),
    ...(fact.unique === true ? { recordedUnique: true } : {}),
    ...(fact.relates_to === undefined ? {} : { relatesTo: fact.relates_to }),
  };
}

/** Tables named after FROM or JOIN, by their last part. */
const FROM_TABLE = /\b(?:from|join)\s+(?:["`\w$]+\.)*["`]?([\w$]+)/giu;

/**
 * The marts and tables among these names that SQL written by hand reads, where the cube doesn't
 * say which mart it is on. Dipper can't tell what such SQL returns, so these only ever add a
 * personal mark to a column of the same name. They never say one is safe.
 */
function namedInSql(cube: ModelCube, names: readonly string[]): string[] {
  if (cube.sql === undefined || martNameOf(cube) !== undefined) {
    return [];
  }
  const found = namesFound(
    cube,
    names.map((name) => name.toLowerCase()),
  );
  return [...new Set(names)].filter((name) => found.has(name.toLowerCase()));
}

/** The mart whose dbt description marks the column personal, where the cube's own SQL reads it. */
export function markedBySql(
  cube: ModelCube,
  marts: readonly Mart[],
  column: string,
): string | undefined {
  const flagging = marts.filter(({ columns }) =>
    columns.some(({ name, pii }) => pii === true && sameColumn(name, column)),
  );
  return namedInSql(
    cube,
    flagging.map(({ name }) => name),
  )[0];
}

/**
 * The columns a cube reads, as one mart: what dbt or a warehouse review describes, with what
 * people recorded on the cube with cube.review laid over it. This is the one place the rest of
 * Dipper learns a column's facts. Undefined for a cube nobody has described or reviewed.
 */
export function columnsOf(cube: ModelCube, marts: readonly Mart[]): CubeMart | undefined {
  const described = describedColumns(cube, marts);
  const facts = recordedFacts(cube);
  if (facts.length === 0) {
    return described;
  }
  const base: CubeMart = described ?? {
    name: martNameOf(cube) ?? cube.name,
    file: `model/cubes/${cube.name}.yml`,
    layer: "mart",
    columns: [],
    lookups: lookupsIn(cube)?.lookups ?? [],
    partial: true,
  };
  const known = base.columns.map((column) =>
    facts
      .filter(({ name }) => sameColumn(name, column.name))
      .reduce((each, fact) => reviewedColumn(each, fact), column),
  );
  const added = facts
    .filter(({ name }) => !base.columns.some((column) => sameColumn(column.name, name)))
    .map((fact) =>
      reviewedColumn(
        {
          name: fact.name,
          unique: false,
          notNull: false,
          ...(markedBySql(cube, marts, fact.name) === undefined ? {} : { pii: true }),
          from: { mart: base.name, column: fact.name },
        },
        fact,
      ),
    );
  return { ...base, columns: [...known, ...added] };
}

/** Whether somebody has described or reviewed the column, so its facts can be relied on. */
export const isKnown = (
  mart: { readonly columns: readonly Pick<CubeColumn, "name" | "undescribed">[] } | undefined,
  column: string,
): boolean =>
  mart?.columns.some(
    ({ name, undescribed }) => undescribed !== true && sameColumn(name, column),
  ) === true;

/** The facts on these columns of the cube, from dbt, its warehouse review, or cube.review. */
export function readFacts(
  cube: ModelCube,
  marts: readonly Mart[],
  reads: readonly string[],
): ReadFacts {
  const mart = columnsOf(cube, marts);
  return {
    personal: new Set(
      (mart?.columns ?? []).filter(({ pii }) => pii === true).map(({ name }) => name.toLowerCase()),
    ),
    unreviewed: reads.filter((read) => !isKnown(mart, read)),
  };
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
    const picked = columns.find((each) => sameColumn(nameOfPicked(each), name));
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
  const on = cubesByMart(model, marts);
  const cubes = [...new Map(marts.flatMap((mart) => on.get(mart) ?? []).map((c) => [c.name, c]))];
  return cubes
    .filter(([name]) => name !== reading.name)
    .map(([name, cube]) => ({
      cube,
      nameOf: (column: string): string | undefined => {
        const from = originOf(reading, column);
        return on.get(from.mart)?.some((peer) => peer.name === name) === true
          ? nameIn(cube, from.mart, from.column)
          : undefined;
      },
    }));
}

/** The table names a cube reads, for finding them in another cube's SQL. */
function tableNamesOf(cube: ModelCube): string[] {
  const mart = martNameOf(cube);
  return mart === undefined
    ? [...(cube.sql ?? "").matchAll(FROM_TABLE)].flatMap(([, name]) => name ?? [])
    : [mart];
}

/** The cubes that read a table this cube's own SQL names. They can only mark a column personal. */
function peersBySql(model: readonly Located[], cube: ModelCube): Peer[] {
  if (cube.sql === undefined) {
    return [];
  }
  const others = model.filter((each) => each.cube.name !== cube.name);
  const shared = namedInSql(
    cube,
    others.flatMap((each) => tableNamesOf(each.cube)),
  );
  const on = cubesByMart(others, shared);
  return shared.flatMap((mart) =>
    (on.get(mart) ?? []).map((peer) => ({
      cube: peer,
      nameOf: (column: string) => nameIn(peer, mart, column),
      flagsOnly: true,
    })),
  );
}

/** The other cubes that may govern columns read by this cube. */
export function peersAround(model: readonly Located[], cube: ModelCube): Peer[] {
  const reading = readingOf(cube);
  return reading === undefined ? peersBySql(model, cube) : peersOf(model, reading);
}

/** As readFacts, with the client's marts read only when there is a column to look up. */
export async function factsIn(
  repoDir: string,
  cube: ModelCube,
  reads: readonly string[],
): Promise<ReadFacts> {
  return readFacts(cube, reads.length === 0 ? [] : await optionalMarts(repoDir), reads);
}
