// Explicit Cube-to-Cube joins (concept/metrics.md#joining-cubes): planning a many-to-one or
// one-to-one join between cubes (using dbt marts and tests when present), checking warehouse
// column types on composite keys, counting untested keys and running crossing queries in a private
// Cube draft, and previewing, adding, or removing joins (including joins declared on a drafted cube).
import type { Context } from "../command.ts";
import type { Warehouse } from "../cube/client.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError, invalidInput } from "../errors.ts";
import { optionalMarts } from "../model/warehouse.ts";
import type { Mart } from "../marts/dbt.ts";
import { withCubeDraft, type DraftFile } from "../model/cube-draft.ts";
import {
  cubesIn,
  findCube,
  readModel,
  runnableIn,
  runnableMembersOf,
  type Located,
  type ModelCube,
} from "../model/model.ts";
import { runInCube, writeChecked } from "../model/publish.ts";
import { refuseUsedJoin } from "../model-uses.ts";
import { sameColumn } from "../model/column-facts.ts";
import { listMember } from "../model/member-edit.ts";
import { addJoin, dropJoin, addMember } from "../model/write.ts";
import { readTablesNamed } from "../warehouse/tables.ts";
import { calendarJoinIsDippers, isCalendar } from "./calendar-file.ts";
import {
  checkGeoAccess,
  geographyKey,
  isGeography,
  matchLevel,
  missingGeoCube,
} from "./geo-file.ts";
import { countKey, withKeyCounts, type KeyCheck } from "./key-count.ts";
import { completeKey, keySql, testsKey } from "./key-sql.ts";
import { locationJoin, matchCounts, removeMatching } from "./location-join.ts";
import { suggestLocation, ZIP } from "./location-fields.ts";
import type { Joined, JoinInput, JoinPreview, USLocation } from "./join-schema.ts";
import { columnsOf, tablesOf, type CubeMart } from "../model/reads.ts";

interface JoinTypes {
  readonly from: string;
  readonly to: string;
  readonly pairs: readonly { readonly column: string; readonly toColumn: string }[];
}

/** A join worked out and not yet made. */
export interface JoinPlan {
  readonly suggested?: USLocation;
  readonly previewCount?: boolean;
  readonly namedJoin?: boolean;
  readonly also?: readonly DraftFile[];
  readonly coverageMeasure?: string;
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
  readonly keyCheck?: KeyCheck;
  /**
   * Set for a one-to-one join that rests on what a person recorded, for Cube to count the cube's
   * own side too.
   */
  readonly ownKey?: { readonly check: KeyCheck; readonly columns: readonly string[] };
  /** Composite joins must not coerce either side's keys. */
  readonly types?: JoinTypes;
}

/** What one side of a join reads: its cube name, its known columns, and its table. */
interface Side {
  readonly cube: string;
  /** Its columns, from dbt, a warehouse review, or cube.review. */
  readonly mart: CubeMart | undefined;
  /** Undefined for SQL written by hand, which reads no one table. */
  readonly table: string | undefined;
}

/** The columns a join is on, and whether a dbt relationships test or a review relates them. */
interface Columns {
  readonly column: string;
  readonly toColumn: string;
  readonly related: boolean;
}

/** A removal of a join worked out and not yet made. */
interface Unjoined {
  readonly file: string;
  readonly text: string;
  readonly check: CubeQuery | undefined;
}

function tablePart(part: string, snowflake: boolean): string {
  const quoted = /^"((?:[^"]|"")*)"$/u.exec(part)?.[1]?.replaceAll('""', '"');
  return snowflake ? (quoted ?? part.toUpperCase()) : (quoted ?? part).toLowerCase();
}

/** Use the actual tables bound to the cubes, not dbt's optional column type hints. */
async function typesOf(context: Context, table: string): Promise<Map<string, string>> {
  const snowflake = context.cube.warehouse === "snowflake";
  const parts = table.split(".").map((part) => tablePart(part, snowflake));
  const name = parts.at(-1) ?? "";
  const database = snowflake && parts.length === 3 ? parts[0] : undefined;
  const found = await readTablesNamed(context, name, database);
  const [matched, ...others] = found.filter(({ catalog, schema, name: candidate }) =>
    [catalog, schema, candidate]
      .slice(-parts.length)
      .every((part, index) => (snowflake ? part : part.toLowerCase()) === parts[index]),
  );
  if (matched === undefined || others.length > 0) {
    throw new CommandError("conflict", `Cube could not identify the warehouse table ${table}.`);
  }
  return new Map(
    Object.entries(matched.columns).map(([column, type]) => [
      snowflake ? column : column.toLowerCase(),
      type,
    ]),
  );
}

/** Mixed types can make distinct target keys equal after the warehouse coerces them. */
async function checkJoinTypes(context: Context, { from, to, pairs }: JoinTypes): Promise<void> {
  const sources = await typesOf(context, from);
  const targets = from === to ? sources : await typesOf(context, to);
  const snowflake = context.cube.warehouse === "snowflake";
  for (const { column, toColumn } of pairs) {
    const source = sources.get(tablePart(column, snowflake)) ?? "";
    const target = targets.get(tablePart(toColumn, snowflake)) ?? "";
    if (source === "" || source !== target) {
      throw new CommandError(
        "conflict",
        `Composite join columns must have the same warehouse type. ${from}.${column} is ${source === "" ? "unknown" : source}; ${to}.${toColumn} is ${target === "" ? "unknown" : target}. Make the types match in the dbt model, with dbt.draft, or join on one column.`,
      );
    }
  }
}

/** The cube's known columns (when it has any) and its own table. */
function sideOf({ cube }: Located, marts: readonly Mart[]): Side {
  const [table] = tablesOf(cube);
  return { cube: cube.name, mart: columnsOf(cube, marts), table };
}

/**
 * Both tables, which the warehouse types of joined columns are read from. Throws when a side reads
 * SQL written by hand, as Dipper then has no table to read them from.
 */
function typesOfSides(
  sides: { readonly from: Side; readonly to: Side },
  names: { readonly cube: string; readonly to: string },
  pairs: readonly Columns[],
): JoinTypes {
  const { from, to } = sides;
  if (from.table === undefined || to.table === undefined) {
    const hand = from.table === undefined ? names.cube : names.to;
    throw new CommandError(
      "conflict",
      `The ${hand} cube reads SQL of its own, not a table, so Dipper can't check that the joined columns have the same warehouse type. Join it on one column, or write the join with cube.edit.`,
    );
  }
  return { from: from.table, to: to.table, pairs };
}

/** Throws when the mart is known to have no such column. `fix` names what would describe it. */
function mustHave(mart: Mart, column: string, fix: string): void {
  if (!mart.columns.some(({ name }) => name === column)) {
    const names = mart.columns.map(({ name }) => name).join(", ");
    throw invalidInput(
      `${mart.name} has no column ${column} that Dipper knows. Its columns: ${names}. ${fix}`,
    );
  }
}

function checkDistinct(owner: string, columns: readonly string[]): void {
  const repeated = columns.find((column, index) => columns.indexOf(column) !== index);
  if (repeated !== undefined) {
    throw invalidInput(`${owner}.${repeated} is named more than once in the join key.`);
  }
}

/** Throws when dbt describes no such column, or the join key names it twice. */
export function checkColumns(
  mart: Mart,
  columns: readonly string[],
  fix = "If the table has it, describe it with dbt.draft.",
): void {
  for (const column of columns) {
    mustHave(mart, column, fix);
  }
  checkDistinct(mart.name, columns);
}

/**
 * Checks columns against the side's own where all of them are known, and always rejects
 * duplicates. A cube known only by what people reviewed may have others, which Cube then checks.
 */
function checkSideColumns(side: Side, columns: readonly string[]): void {
  if (side.mart !== undefined && side.mart.partial !== true) {
    checkColumns(side.mart, columns, `If ${side.cube} reads it, record it with cube.review.`);
    return;
  }
  checkDistinct(side.cube, columns);
}

/** A column of the cube that dbt or a review says points at the joined one. */
interface Relation {
  readonly column: string;
  readonly toColumn: string;
}

/** Every column dbt relates to the joined mart, or a person recorded as pointing at the cube. */
function relationsOf(from: Side, to: Side): Relation[] {
  return (from.mart?.columns ?? []).flatMap(({ name, references, relatesTo }) => {
    if (references !== undefined && references.mart === to.mart?.name) {
      return [{ column: name, toColumn: references.column }];
    }
    return relatesTo?.cube === to.cube ? [{ column: name, toColumn: relatesTo.column }] : [];
  });
}

/** The relation to join on: the column asked for, or the only one there is. */
function relatedOf(ask: JoinInput, from: Side, to: Side): Relation | undefined {
  const relations = relationsOf(from, to);
  const { column: asked } = ask;
  if (asked !== undefined) {
    return relations.find(({ column }) => sameColumn(column, asked));
  }
  const [only, ...more] = relations;
  if (only === undefined) {
    throw invalidInput(
      `Nothing says which column of ${from.cube} points at ${to.cube}. Name the columns with column and to_column, or record it with cube.review and relates_to.`,
    );
  }
  if (more.length > 0) {
    const names = relations.map(({ column }) => column).join(" and ");
    throw invalidInput(
      `${names} of ${from.cube} each point at ${to.cube}. Name the one to join on with column.`,
    );
  }
  return only;
}

function singlePair(ask: JoinInput, from: Side, to: Side): Columns {
  const related = relatedOf(ask, from, to);
  const column = ask.column ?? related?.column ?? "";
  const toColumn = ask.to_column ?? related?.toColumn;
  if (toColumn === undefined) {
    throw invalidInput(
      `Nothing relates ${from.cube}.${column} to ${to.cube}, so name ${to.cube}'s column with to_column.`,
    );
  }
  return { column, toColumn, related: related?.toColumn === toColumn };
}

function pairsOf(ask: JoinInput, from: Side, to: Side): Columns[] {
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

/** Throws when the cubes can't be joined this way, or already are. */
function mustBeJoinable(home: ModelCube, other: ModelCube): void {
  if (home.name === other.name) {
    throw invalidInput("A cube isn't joined to itself.");
  }
  if (isCalendar(other)) {
    throw new CommandError("conflict", calendarJoinIsDippers(home.name));
  }
  if ((home.joins ?? []).some(({ name }) => name === other.name)) {
    throw new CommandError(
      "conflict",
      `${home.name} already joins ${other.name}. To change the join, remove it with cube.join.remove and add it again.`,
    );
  }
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

/**
 * A query that crosses the join: the cube's first metric by the joined cube's first dimension a
 * query may name, or beside its first metric where it has none.
 */
function crossingQuery(home: ModelCube, other: ModelCube): CubeQuery | undefined {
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

function isUniqueTested(mart: Mart | undefined, columns: readonly string[]): boolean {
  if (mart === undefined) {
    return false;
  }
  return columns.length === 1
    ? mart.columns.some(({ name, unique }) => name === columns[0] && unique)
    : testsKey(mart, columns);
}

/** Whether a person recorded one of the columns as different on every row, so all are together. */
const isRecordedUnique = (mart: CubeMart | undefined, columns: readonly string[]): boolean =>
  mart?.columns.some(
    ({ name, recordedUnique }) =>
      recordedUnique === true && columns.some((each) => sameColumn(each, name)),
  ) === true;

/** Whether dbt, and not only a review, says what columns the side has. */
const isDescribed = ({ mart }: Side): boolean => mart !== undefined && mart.partial !== true;

function unmatchedWarning(from: Side, to: Side, column: string, toColumn: string): string {
  if (isDescribed(from) && isDescribed(to)) {
    return `dbt doesn't test that every ${column} of ${from.mart?.name ?? from.cube} is found in ${to.mart?.name ?? to.cube}.${toColumn}, so rows with no match show under an empty value.`;
  }
  return `Rows of ${from.cube} whose ${column} isn't found in ${to.cube}.${toColumn} show under an empty value.`;
}

function untestedWarning(to: Side, toColumn: string): string {
  if (isDescribed(to)) {
    return `dbt doesn't test ${to.mart?.name ?? to.cube}.${toColumn} as unique, so Cube counts it before the join is added. A unique test in dbt would keep it so.`;
  }
  return `Cube counts ${to.cube}.${toColumn} for uniqueness before the join is added.`;
}

/** What the person should know before the join is there. */
function warningsOf(from: Side, to: Side, pairs: readonly Columns[], tested: boolean): string[] {
  const [first, ...rest] = pairs;
  if (first === undefined || rest.length > 0) {
    return [
      "Cube counts the joined columns together before adding the join. Rows with no match on every pair show under an empty value.",
    ];
  }
  const { column, toColumn, related } = first;
  return [
    ...(related ? [] : [unmatchedWarning(from, to, column, toColumn)]),
    ...(tested ? [] : [untestedWarning(to, toColumn)]),
  ];
}

/**
 * What Cube must count of the cube's own side of a one-to-one join, where two of its rows meeting
 * the same row would count it twice. Nothing when dbt tests the columns as unique. A person's
 * record of it is counted, never taken on trust. Throws when neither says so.
 */
function ownKeyOf(
  home: Located,
  from: Side,
  pairs: readonly Columns[],
  warehouse: Warehouse | undefined,
): JoinPlan["ownKey"] {
  const columns = pairs.map(({ column }) => column);
  if (isUniqueTested(from.mart, columns)) {
    return undefined;
  }
  if (!isRecordedUnique(from.mart, columns)) {
    const named = columns.join(", ");
    throw new CommandError(
      "conflict",
      `${from.cube} has no reviewed unique ${named}, so the join can't be one-to-one. Run cube.review to record that ${columns.length === 1 ? "it is" : "one of them is"} unique, which Cube counts, or join many-to-one.`,
    );
  }
  return {
    check: withKeyCounts(home, keySql(columns, warehouse), completeKey(columns)),
    columns,
  };
}

function locationWarnings(location: USLocation, level: string, warehouse: Warehouse | undefined) {
  const warnings = [`For the map, exclude missing ${level} codes. Report exclusions separately.`];
  if (warehouse === "snowflake" && (level === "city" || location.latitude !== undefined)) {
    warnings.push(
      "Large inline geography queries can exceed Snowflake’s recommended 1 MB compressed query size. They may be truncated in query history and unavailable for retry.",
    );
  }
  if (location.latitude !== undefined) {
    warnings.push(
      "Coordinate matches use conservative county interiors. Boundary gaps and points outside coverage are unmatched.",
    );
  }
  if (location.zip !== undefined) {
    warnings.push("ZIP matches approximate Census ZIP areas, not USPS delivery addresses.");
  }
  if (location.country === undefined && location.latitude === undefined) {
    warnings.push("No country field. Use only with US locations.");
  }
  if (level === "city") {
    warnings.push("City names must match one Census place within their state.");
  }
  return warnings;
}

function automaticJoin(
  warehouse: Warehouse | undefined,
  model: readonly Located[],
  home: Located,
  other: Located,
  mart: Mart | undefined,
  ask: JoinInput,
  location: USLocation,
): JoinPlan {
  if (
    !isGeography(ask.to) ||
    ask.column !== undefined ||
    ask.to_column !== undefined ||
    ask.columns ||
    ask.relationship === "one_to_one"
  ) {
    throw invalidInput(
      "Use us_location only for a many-to-one join to geo, geo_states, geo_cities or geo_counties, instead of explicit join columns.",
    );
  }
  const { text, coverageMeasure, direct } = locationJoin(
    warehouse,
    model,
    home,
    other,
    mart,
    location,
  );
  const key = geographyKey(ask.to);
  const level = matchLevel(ask.to);
  const sql = direct ?? `{CUBE}.dipper_${key} = {${ask.to}}.${key}`;
  const [first] = runnableMembersOf(home.cube, "measures");
  const measure = coverageMeasure ?? first;
  return {
    cube: ask.cube,
    to: ask.to,
    file: home.file,
    text: addJoin(text, ask.cube, { name: ask.to, sql, relationship: "many_to_one" }),
    sql,
    coverageMeasure: coverageMeasure ?? `${ask.cube}.dipper_preview_rows`,
    previewCount: coverageMeasure === undefined,
    namedJoin: direct !== undefined,
    toColumns: [key],
    tested: false,
    check:
      measure === undefined
        ? crossingQuery(home.cube, other.cube)
        : { measures: [measure], dimensions: [`${ask.to}.${level}`], limit: 1 },
    keyCheck: withKeyCounts(other, key),
    warnings: locationWarnings(location, level, warehouse),
  };
}

/** Throws when joining a geography on these columns would show what they hold to more people. */
function checkGeographyKeys(
  model: readonly Located[],
  home: ModelCube,
  mart: Mart | undefined,
  pairs: readonly Columns[],
): void {
  for (const { column } of pairs) {
    if (ZIP.test(column)) {
      throw new CommandError(
        "forbidden",
        "A ZIP is not a metro, county or state code. For metro matching, use us_location instead.",
      );
    }
    checkGeoAccess(model, home, mart, column);
  }
}

/** The join as planned in this model, which may hold a cube not yet written. */
export function planJoinIn(
  warehouse: Warehouse | undefined,
  { model, marts }: { readonly model: readonly Located[]; readonly marts: readonly Mart[] },
  ask: JoinInput,
): JoinPlan {
  const home = findCube(model, ask.cube);
  const other = findCube(model, ask.to);
  mustBeJoinable(home.cube, other.cube);
  const sides = { from: sideOf(home, marts), to: sideOf(other, marts) };
  const { from, to } = sides;
  if (ask.us_location !== undefined) {
    return automaticJoin(warehouse, model, home, other, from.mart, ask, ask.us_location);
  }
  const pairs = pairsOf(ask, from, to);
  const types = pairs.length > 1 ? typesOfSides(sides, ask, pairs) : undefined;
  const toColumns = pairs.map(({ toColumn }) => toColumn);
  checkSideColumns(
    from,
    pairs.map(({ column }) => column),
  );
  checkSideColumns(to, toColumns);
  if (isGeography(ask.to)) {
    checkGeographyKeys(model, home.cube, from.mart, pairs);
  }
  const tested = isUniqueTested(to.mart, toColumns);
  const sql = pairs
    .map(({ column, toColumn }) => `{CUBE}.${column} = {${ask.to}}.${toColumn}`)
    .join(" AND ");
  const relationship = ask.relationship ?? "many_to_one";
  const ownKey = relationship === "one_to_one" ? ownKeyOf(home, from, pairs, warehouse) : undefined;
  const text = addJoin(home.text, ask.cube, { name: ask.to, sql, relationship });
  return {
    cube: ask.cube,
    to: ask.to,
    file: home.file,
    text,
    sql,
    toColumns,
    tested,
    warnings: warningsOf(from, to, pairs, tested),
    check: crossingQuery(home.cube, other.cube),
    ...(tested ? {} : { keyCheck: withKeyCounts(other, keySql(toColumns, warehouse)) }),
    ...(ownKey === undefined ? {} : { ownKey }),
    ...(types === undefined ? {} : { types }),
  };
}

/** Build a new starter model's orders cube with the same reference SQL and access checks as
 * cube.join.add. Only for initial generation, before the repo has a live Cube. */
export async function starterMetroJoin(
  repoDir: string,
  location: Required<Pick<USLocation, "city" | "state" | "country">> & USLocation,
): Promise<DraftFile> {
  const [model, marts] = await Promise.all([readModel(repoDir), optionalMarts(repoDir)]);
  const cube = "orders";
  let home = findCube(model, cube);
  for (const to of ["geo", "geo_states", "geo_counties", "geo_cities"]) {
    const { file, text } = planJoinIn(
      "duckdb",
      { model: [...model.filter((m) => m.cube.name !== cube), home], marts },
      {
        cube,
        to,
        us_location:
          to === "geo_cities"
            ? { city: location.city, state: location.state, country: location.country }
            : location,
      },
    );
    home = findCube(cubesIn(file, text), cube);
  }
  return { file: home.file, text: home.text };
}

function propose(ask: JoinInput, model: readonly Located[], marts: readonly Mart[]) {
  if (
    !isGeography(ask.to) ||
    ask.column !== undefined ||
    ask.to_column !== undefined ||
    ask.columns ||
    ask.us_location
  ) {
    return undefined;
  }
  const { cube } = findCube(model, ask.cube);
  return suggestLocation(cube, columnsOf(cube, marts), ask.to);
}

async function installableReference(context: Context, model: readonly Located[], ask: JoinInput) {
  return isGeography(ask.to) &&
    (ask.us_location !== undefined || ask.to_column?.toLowerCase() === geographyKey(ask.to))
    ? missingGeoCube(context.repoDir, model, ask.to)
    : undefined;
}

/** The join as planned from the client repo. Throws when it can't be made. */
async function planJoin(context: Context, input: JoinInput, preview = false): Promise<JoinPlan> {
  const [model, marts] = await Promise.all([
    readModel(context.repoDir, context.modelEdits),
    optionalMarts(context.repoDir),
  ]);
  const suggested = preview ? propose(input, model, marts) : undefined;
  const ask = suggested ? { ...input, us_location: suggested } : input;
  const reference = await installableReference(context, model, ask);
  const installed = reference === undefined ? [] : cubesIn(reference.file, reference.text);
  const planned = planJoinIn(
    context.cube.warehouse,
    { model: [...model, ...installed], marts },
    ask,
  );
  const plan = suggested ? { ...planned, suggested } : planned;
  if (reference === undefined) {
    return plan;
  }
  const label = ask.to === "geo" ? "US metro" : ask.to;
  return {
    ...plan,
    also: [reference],
    warnings: [...plan.warnings, `Adding this join also installs the ${label} reference cube.`],
  };
}

const told = ({ cube, to, file, sql, warnings }: JoinPlan): Joined => ({
  cube,
  to,
  file,
  sql,
  warnings,
});

/** What Cube counted of the joined side's column, where dbt doesn't test it. */
async function counted(
  context: Context,
  plan: JoinPlan,
): Promise<{ rows: number; values: number } | undefined> {
  if (plan.types !== undefined) {
    await checkJoinTypes(context, plan.types);
  }
  if (plan.keyCheck === undefined) {
    return undefined;
  }
  const { rows, keys } = await countKey(context, plan.keyCheck);
  return { rows, values: keys };
}

/** Why a counted key can't be joined on: it has repeated or missing values. Nothing when it can. */
function repeats(
  plan: JoinPlan,
  count: { rows: number; values: number } | undefined,
): string | undefined {
  if (count === undefined || count.rows === count.values) {
    return undefined;
  }
  const columns = plan.toColumns.join(", ");
  if (plan.toColumns.length > 1) {
    return `The key (${columns}) of ${plan.to} has repeated or missing values: its ${String(count.rows)} rows hold ${String(count.values)} values. The join wasn't added. Choose columns that together identify every row of ${plan.to}.`;
  }
  return `${columns} isn't different on every row of ${plan.to}: its ${String(count.rows)} rows hold ${String(count.values)} values. Joining on it would count ${plan.cube}'s rows more than once, so the join wasn't added. Join on a column that tells ${plan.to}'s rows apart. If each ${plan.cube} row meets many ${plan.to} rows, join ${plan.to} to ${plan.cube} instead: a join starts from the cube with many rows.`;
}

/** Why the cube's own side can't be one-to-one, once Cube has counted what a person recorded. */
async function ownRepeats(context: Context, { cube, ownKey }: JoinPlan) {
  if (ownKey === undefined) {
    return undefined;
  }
  const { rows, keys } = await countKey(context, ownKey.check);
  return rows === keys
    ? undefined
    : `${ownKey.columns.join(", ")} was recorded as unique in ${cube}, but its ${String(rows)} rows with a value hold ${String(keys)} values, so the join can't be one-to-one and wasn't added. Join many-to-one, and correct the record with cube.review and unique false.`;
}

/** What Cube counted of the join's keys, and why it can't be made when one of them repeats. */
async function keysOf(context: Context, plan: JoinPlan) {
  const count = await counted(context, plan);
  return { count, repeated: repeats(plan, count) ?? (await ownRepeats(context, plan)) };
}

const crossing = (plan: JoinPlan): { what: string; query: CubeQuery } | undefined =>
  plan.check === undefined
    ? undefined
    : { what: `${plan.cube} joined to ${plan.to}`, query: plan.check };

function previewText(plan: JoinPlan) {
  if (plan.previewCount !== true) {
    return plan.text;
  }
  const name = "dipper_preview_rows";
  const place = { cube: plan.cube, list: "measures" } as const;
  const text = addMember(plan.text, place, { name, type: "count" });
  return listMember(text, findCube(cubesIn(plan.file, plan.text), plan.cube).cube, name);
}

/** The join as it would be, checked by Cube, with nothing written. */
export async function previewJoin(context: Context, ask: JoinInput): Promise<JoinPreview> {
  const plan = await planJoin(context, ask, true);
  const { count, repeated } = await keysOf(context, plan);
  const check = crossing(plan);
  let coverage: JoinPreview["coverage"];
  if (check !== undefined) {
    coverage = await withCubeDraft(
      context,
      { ...plan, text: previewText(plan), ...(plan.also ? { beside: plan.also } : {}) },
      async (cube) => {
        await runInCube(context, cube, { ...check, done: "changed" });
        return plan.coverageMeasure === undefined
          ? undefined
          : matchCounts(
              context,
              cube,
              plan.cube,
              plan.coverageMeasure,
              plan.to,
              plan.namedJoin === true,
            );
      },
    );
  }
  return {
    ...told(plan),
    ...(plan.suggested ? { suggested: plan.suggested } : {}),
    ...(coverage && plan.coverageMeasure !== undefined
      ? { coverage, coverageMeasure: plan.coverageMeasure }
      : {}),
    warnings: repeated === undefined ? plan.warnings : [repeated],
    key: { column: plan.toColumns.join(", "), tested: plan.tested, ...count },
  };
}

/** Adds the join to the cube's file and commits it as the person, once Cube has checked it. */
export async function addJoinTo(context: Context, ask: JoinInput): Promise<Joined> {
  return writeChecked(context, {
    done: "changed",
    plan: async () => planJoin(context, ask),
    first: async (plan) => {
      const { repeated } = await keysOf(context, plan);
      if (repeated !== undefined) {
        throw new CommandError("conflict", repeated);
      }
    },
    check: crossing,
    commit: (plan) => ({ message: `Join ${plan.cube} to ${plan.to}`, result: told(plan) }),
  });
}

async function planUnjoin(context: Context, name: string, to: string): Promise<Unjoined> {
  const model = await readModel(context.repoDir);
  const home = findCube(model, name);
  if (!(home.cube.joins ?? []).some((join) => join.name === to)) {
    throw new CommandError("not_found", `${name} has no join to ${to}.`);
  }
  if (model.some(({ cube }) => cube.name === to && isCalendar(cube))) {
    throw new CommandError("conflict", calendarJoinIsDippers(name));
  }
  await refuseUsedJoin(context, model, name, to);
  const dropped = dropJoin(home.text, name, to);
  const text = isGeography(to) ? await removeMatching(context, model, home, dropped, to) : dropped;
  const { cube } = findCube(cubesIn(home.file, text), name);
  // A cube nobody can query is checked with another's member: Cube compiles the whole model for it.
  return { file: home.file, text, check: runnableIn([cube, ...model.map((each) => each.cube)]) };
}

/** Takes the join out of the cube's file and commits it as the person, once Cube has run it. */
export async function removeJoin(
  context: Context,
  name: string,
  to: string,
): Promise<{ cube: string; to: string; file: string }> {
  return writeChecked(context, {
    done: "removed",
    plan: async () => planUnjoin(context, name, to),
    check: ({ check }) =>
      check === undefined ? undefined : { what: `${name} without its join to ${to}`, query: check },
    commit: ({ file }) => ({
      message: `Remove the join from ${name} to ${to}`,
      result: { cube: name, to, file },
    }),
  });
}

/** Why each join on a drafted cube can't be made: a joined key that repeats. */
export async function joinRepeats(
  context: Context,
  plan: { readonly joins: readonly JoinPlan[] },
): Promise<string[]> {
  const found: string[] = [];
  // One at a time, so Cube is asked for one draft's counts after another.
  for (const join of plan.joins) {
    const { repeated } = await keysOf(context, join);
    if (repeated !== undefined) {
      found.push(repeated);
    }
  }
  return found;
}

/** Runs a query across each join from a drafted cube's file. Throws when Cube can't. */
export async function runJoins(
  context: Context,
  plan: DraftFile & { readonly joins: readonly JoinPlan[] },
): Promise<void> {
  const checks = plan.joins.flatMap((join) => {
    const check = crossing(join);
    return check === undefined ? [] : [check];
  });
  if (checks.length === 0) {
    return;
  }
  await withCubeDraft(context, plan, async (cube) => {
    for (const check of checks) {
      await runInCube(context, cube, { ...check, done: "published" });
    }
  });
}
