// A many-to-one join between dbt marts (concept/metrics.md#joining-cubes). dbt can name a
// single column pair. Cube checks composite keys, and single joined columns dbt doesn't test.
import type { Context } from "../command.ts";
import type { Warehouse } from "../cube/client.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { readRelations, type Mart, type MartColumn } from "../marts/dbt.ts";
import type { DraftFile } from "../model/cube-draft.ts";
import {
  findCube,
  readModel,
  runnableMembersOf,
  type Located,
  type ModelCube,
} from "../model/model.ts";
import { addJoin, addMember } from "../model/write.ts";
import { calendarJoinIsDippers, isCalendar } from "./calendar-file.ts";
import type { JoinTypes } from "./join-types.ts";
import { columnsOf, martNameOf, tablesOf, unnamedMart } from "./reads.ts";
import { keySql, testsKey } from "./key-sql.ts";

interface ColumnPair {
  readonly column: string;
  readonly to_column: string;
}

/** A single pair can come from dbt. A composite join names every pair. */
export interface JoinAsk {
  readonly cube: string;
  readonly to: string;
  readonly column?: string | undefined;
  readonly to_column?: string | undefined;
  readonly columns?: readonly ColumnPair[] | undefined;
  /** many_to_one unless the ask says one_to_one. */
  readonly relationship?: "many_to_one" | "one_to_one" | undefined;
}

/** A join worked out and not yet made. */
export interface JoinPlan {
  readonly cube: string;
  readonly to: string;
  readonly file: string;
  /** The cube's file with the join. */
  readonly text: string;
  /** The join as Cube reads it, such as {CUBE}.customer_id = {customers}.customer_id. */
  readonly sql: string;
  readonly toColumns: readonly string[];
  /** Whether dbt tests the single joined column as unique. */
  readonly tested: boolean;
  readonly warnings: string[];
  /** A query that crosses the join, for Cube to run. */
  readonly check: CubeQuery | undefined;
  /** Set when dbt doesn't test the joined column, for Cube to count it. */
  readonly keyCheck?: DraftFile & { readonly rows: string; readonly keys: string };
  /** Composite joins must not coerce either side's keys. */
  readonly types?: JoinTypes;
}

/** What one side of a join reads: its columns, its lookups' among them, and its table. */
interface Side {
  readonly mart: Mart;
  /** Undefined for SQL written by hand, which reads no one table. */
  readonly table: string | undefined;
}

/**
 * The columns a cube reads, its lookups' among them, and its own mart's table. Throws for a cube
 * with SQL of its own that names no mart, or on a mart the dbt project doesn't describe.
 */
function martOf({ cube }: Located, marts: readonly Mart[]): Side {
  const [table] = tablesOf(cube);
  const mart = columnsOf(cube, marts);
  if (mart === undefined) {
    throw new CommandError(
      "conflict",
      martNameOf(cube) === undefined
        ? unnamedMart(cube.name)
        : `The ${cube.name} cube doesn't read a dbt mart Dipper knows, so its joins are written in the client repo.`,
    );
  }
  return { mart, table };
}

/**
 * Both tables, which the warehouse types of joined columns are read from. Throws when a side reads
 * SQL written by hand, as Dipper then has no table to read them from.
 */
function typesOfSides(
  sides: { readonly from: Side; readonly to: Side },
  names: { readonly cube: string; readonly to: string },
  pairs: readonly JoinColumns[],
): JoinTypes {
  const { from, to } = sides;
  if (from.table === undefined || to.table === undefined) {
    const hand = from.table === undefined ? names.cube : names.to;
    throw new CommandError(
      "conflict",
      `The ${hand} cube reads SQL of its own, not a table, so Dipper can't check that the joined columns have the same warehouse type. Join it on one column, or write the join in the client repo.`,
    );
  }
  return { from: from.table, to: to.table, pairs };
}

/** Throws when dbt describes no such column, or the join key names it twice. */
export function checkColumns(mart: Mart, columns: readonly string[]): void {
  for (const column of columns) {
    mustHave(mart, column);
  }
  const repeated = columns.find((column, index) => columns.indexOf(column) !== index);
  if (repeated !== undefined) {
    throw invalidInput(`${mart.name}.${repeated} is named more than once in the join key.`);
  }
}

function mustHave(mart: Mart, column: string): void {
  if (!mart.columns.some(({ name }) => name === column)) {
    const names = mart.columns.map(({ name }) => name).join(", ");
    throw invalidInput(
      `${mart.name} has no column ${column} described in dbt. Its columns: ${names}.`,
    );
  }
}

/** The columns a join is on, and whether dbt's relationships test names them. */
export interface JoinColumns {
  readonly column: string;
  readonly toColumn: string;
  readonly related: boolean;
}

/** The column dbt relates to the joined mart: the one asked for, or the only one there is. */
function relatedOf(ask: JoinAsk, from: Mart, to: Mart): MartColumn | undefined {
  const tests = from.columns.filter(({ references }) => references?.mart === to.name);
  if (ask.column !== undefined) {
    return tests.find(({ name }) => name === ask.column);
  }
  const [only, ...more] = tests;
  if (only === undefined) {
    throw invalidInput(
      `dbt has no relationships test from ${from.name} to ${to.name}, so name the columns with column and to_column.`,
    );
  }
  if (more.length > 0) {
    const names = tests.map(({ name }) => name).join(" and ");
    throw invalidInput(
      `dbt relates ${names} of ${from.name} to ${to.name}. Name the one to join on with column.`,
    );
  }
  return only;
}

/** A single pair: the columns asked for, or the ones dbt's relationships test names. */
function singlePair(ask: JoinAsk, from: Mart, to: Mart): JoinColumns {
  const related = relatedOf(ask, from, to);
  const column = ask.column ?? related?.name ?? "";
  const toColumn = ask.to_column ?? related?.references?.column;
  if (toColumn === undefined) {
    throw invalidInput(
      `dbt doesn't relate ${from.name}.${column} to ${to.name}, so name ${to.name}'s column with to_column.`,
    );
  }
  return { column, toColumn, related: related?.references?.column === toColumn };
}

function pairsOf(ask: JoinAsk, from: Mart, to: Mart): JoinColumns[] {
  if (ask.columns === undefined) {
    return [singlePair(ask, from, to)];
  }
  if (ask.column !== undefined || ask.to_column !== undefined) {
    throw invalidInput("Give columns or column and to_column, not both.");
  }
  return ask.columns.map(({ column, to_column }) => ({
    column,
    toColumn: to_column,
    related: false,
  }));
}

function checkOtherJoinable(home: ModelCube, other: ModelCube): void {
  if ((other.joins ?? []).some(({ name }) => name === home.name)) {
    throw new CommandError(
      "conflict",
      `${other.name} already joins ${home.name}, and Cube follows that join both ways, so ${home.name}'s metrics can already be split by ${other.name}'s dimensions. To find ${home.name} with no ${other.name}, add a count of ${other.name} to ${home.name}'s dbt model with dbt.draft, then a dimension for it. To compare two fact cubes by the dimensions they share, use a multi-fact view.`,
    );
  }
  if (!(other.dimensions ?? []).some(({ primary_key: key }) => key === true)) {
    throw new CommandError(
      "conflict",
      `The ${other.name} cube has no key, which Cube needs to join it. Give it one with cube.change and primary_key first.`,
    );
  }
}

/** A join already on the home cube is allowed when validating its YAML definition. */
export function mustBeJoinable(
  home: ModelCube,
  other: ModelCube,
  { allowExisting = false }: { allowExisting?: boolean } = {},
): void {
  if (home.name === other.name) {
    throw invalidInput("A cube isn't joined to itself.");
  }
  if (isCalendar(other)) {
    throw new CommandError("conflict", calendarJoinIsDippers(home.name));
  }
  if (!allowExisting && (home.joins ?? []).some(({ name }) => name === other.name)) {
    throw new CommandError(
      "conflict",
      `${home.name} already joins ${other.name}. To change the join, remove it with cube.join.remove and add it again.`,
    );
  }
  checkOtherJoinable(home, other);
}

/**
 * A query that crosses the join: the cube's first metric by the joined cube's first dimension a
 * query may name, or beside its first metric where it has none.
 */
function crossing(home: ModelCube, other: ModelCube): CubeQuery | undefined {
  const [measure] = runnableMembersOf(home, "measures");
  if (measure === undefined) {
    return undefined;
  }
  const [dimension] = runnableMembersOf(other, "dimensions");
  if (dimension !== undefined) {
    return { measures: [measure], dimensions: [dimension], limit: 1 };
  }
  const theirs = runnableMembersOf(other, "measures").slice(0, 1);
  return { measures: [measure, ...theirs], limit: 1 };
}

/** The joined cube's file with two counts, for Cube to say whether the key repeats or is empty. */
function keyCheckOf(
  { file, text, cube }: Located,
  columns: readonly string[],
  warehouse: Warehouse | undefined,
): NonNullable<JoinPlan["keyCheck"]> {
  const place = { cube: cube.name, list: "measures" as const };
  const withRows = addMember(text, place, { name: "dipper_rows", type: "count" });
  const counted = addMember(withRows, place, {
    name: "dipper_keys",
    sql: keySql(columns, warehouse),
    type: "count_distinct",
  });
  return {
    file,
    text: counted,
    rows: `${cube.name}.dipper_rows`,
    keys: `${cube.name}.dipper_keys`,
  };
}

/** What the person should know before the join is there. */
function warningsOf(
  from: Mart,
  to: Mart,
  pairs: readonly JoinColumns[],
  tested: boolean,
): string[] {
  const [first, ...rest] = pairs;
  if (first === undefined || rest.length > 0) {
    return [
      "Cube counts the joined columns together before adding the join. Rows with no match on every pair show under an empty value.",
    ];
  }
  const { column, toColumn, related } = first;
  return [
    ...(related
      ? []
      : [
          `dbt doesn't test that every ${column} of ${from.name} is found in ${to.name}.${toColumn}, so rows with no match show under an empty value.`,
        ]),
    ...(tested
      ? []
      : [
          `dbt doesn't test ${to.name}.${toColumn} as unique, so Cube counts it before the join is added. A unique test in dbt would keep it so.`,
        ]),
  ];
}

/**
 * Throws unless dbt tests the cube's own join columns as unique, which a one-to-one join needs:
 * otherwise two of its rows could meet the same row and count it twice.
 */
function mustBeUniqueHere(from: Mart, pairs: readonly JoinColumns[]): void {
  const columns = pairs.map(({ column }) => column);
  const [only] = columns;
  const unique =
    columns.length === 1
      ? from.columns.some(({ name, unique: tested }) => name === only && tested)
      : testsKey(from, columns);
  if (!unique) {
    throw new CommandError(
      "conflict",
      `dbt doesn't test ${columns.join(", ")} of ${from.name} as unique, so the join can't be one-to-one. Add the test in dbt, or join many-to-one.`,
    );
  }
}

/** The join as planned. Throws when it can't be made. */
export async function planJoin(context: Context, ask: JoinAsk): Promise<JoinPlan> {
  const [model, marts] = await Promise.all([
    readModel(context.repoDir),
    readRelations(context.repoDir),
  ]);
  return planJoinIn(context, { model, marts }, ask);
}

/** Validates a join whose column pairs and relationship are already parsed. */
export function validateJoinPairs(
  context: Context,
  {
    home,
    other,
    marts,
  }: { readonly home: Located; readonly other: Located; readonly marts: readonly Mart[] },
  {
    pairs,
    relationship,
  }: {
    readonly pairs: readonly JoinColumns[];
    readonly relationship: "many_to_one" | "one_to_one";
  },
): Omit<JoinPlan, "text"> {
  const sides = { from: martOf(home, marts), to: martOf(other, marts) };
  const [from, to] = [sides.from.mart, sides.to.mart];
  const types =
    pairs.length > 1
      ? typesOfSides(sides, { cube: home.cube.name, to: other.cube.name }, pairs)
      : undefined;
  const toColumns = pairs.map(({ toColumn }) => toColumn);
  checkColumns(
    from,
    pairs.map(({ column }) => column),
  );
  checkColumns(to, toColumns);
  const tested =
    toColumns.length === 1
      ? to.columns.some(({ name, unique }) => name === toColumns[0] && unique)
      : testsKey(to, toColumns);
  const sql = pairs
    .map(({ column, toColumn }) => `{CUBE}.${column} = {${other.cube.name}}.${toColumn}`)
    .join(" AND ");
  if (relationship === "one_to_one") {
    mustBeUniqueHere(from, pairs);
  }
  return {
    cube: home.cube.name,
    to: other.cube.name,
    file: home.file,
    sql,
    toColumns,
    tested,
    warnings: warningsOf(from, to, pairs, tested),
    check: crossing(home.cube, other.cube),
    ...(tested ? {} : { keyCheck: keyCheckOf(other, toColumns, context.cube.warehouse) }),
    ...(types === undefined ? {} : { types }),
  };
}

/** The join as planned in this model, which may hold a cube not yet written. */
export function planJoinIn(
  context: Context,
  { model, marts }: { readonly model: readonly Located[]; readonly marts: readonly Mart[] },
  ask: JoinAsk,
): JoinPlan {
  const home = findCube(model, ask.cube);
  const other = findCube(model, ask.to);
  mustBeJoinable(home.cube, other.cube);
  const sides = { from: martOf(home, marts), to: martOf(other, marts) };
  const pairs = pairsOf(ask, sides.from.mart, sides.to.mart);
  const relationship = ask.relationship ?? "many_to_one";
  const plan = validateJoinPairs(context, { home, other, marts }, { pairs, relationship });
  return {
    ...plan,
    text: addJoin(home.text, ask.cube, { name: ask.to, sql: plan.sql, relationship }),
  };
}
