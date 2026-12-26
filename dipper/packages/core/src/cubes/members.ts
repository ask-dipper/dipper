// The members of a drafted cube, checked against its dbt mart (concept/metrics.md#adding-a-cube):
// its key, its dimensions, and its metrics, each with the mart's columns it reads.
import { CommandError, invalidInput } from "../errors.ts";
import type { Mart, MartColumn } from "../marts/dbt.ts";
import { measureOf, nameOf } from "../metrics/draft.ts";
import { readSql } from "../metrics/plan.ts";
import { readExpression } from "../metrics/expression.ts";
import { segmentOf } from "../metrics/segment-draft.ts";
import type { Measure } from "../model/write.ts";
import { repeatedColumn } from "../model/column-facts.ts";
import type { Readable } from "./access.ts";
import type { CubeDraft, CubeMetric, DimensionDraft } from "./draft.ts";
import { timeSqlOf, type DayZone } from "./day-sql.ts";
import type { Dimension } from "./print.ts";
import { isModelName } from "../model/names.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import { joinedKeySql, keySql, testsKey } from "./key-sql.ts";

/** The cube's key: its columns, and whether dbt tests it as unique and never empty. */
export interface Key {
  /** The key as people read it: the column, or the columns with commas between. */
  readonly column: string;
  /** The mart's columns that are different on every row: one, or several together. */
  readonly columns: readonly string[];
  /** The SQL a key dimension reads: the column, or the columns joined into one value. */
  readonly sql: string;
  /** The SQL Cube counts the key's distinct values by, in the warehouse's own terms. */
  readonly count: string;
  readonly tested: boolean;
  /** The name of the dimension that reads it. */
  readonly dimension: string;
}

export interface Members {
  readonly key: Key;
  readonly dimensions: Dimension[];
  readonly measures: Measure[];
  readonly segments: Measure[];
  /** Every member a person can query, with the columns it reads. */
  readonly readable: Readable[];
  /** The name of the time dimension the metrics are counted by, when the draft names one. */
  readonly date?: string;
}

/** The mart by this name. Throws not_found when the dbt project has none. */
export function findMart(marts: readonly Mart[], name: string): Mart {
  const mart = marts.find((each) => each.name === name);
  if (mart === undefined) {
    throw new CommandError(
      "not_found",
      marts.length === 0
        ? `There is no dbt mart named ${name}: Dipper found none. Find a table with warehouse.catalog and add a cube on it with cube.draft, or record a cube's columns with cube.review.`
        : `The dbt project has no mart named ${name}. See the marts with mart.list.`,
    );
  }
  return mart;
}

/** The mart's column by this name. Throws when the dbt project's YAML has none. */
export function columnOf(mart: Mart, name: string): MartColumn {
  const found = mart.columns.find((column) => column.name === name);
  if (found === undefined) {
    const known = mart.columns.map((column) => column.name).join(", ");
    if (mart.file.startsWith("model/cubes/")) {
      throw invalidInput(
        `${name} isn't a reviewed warehouse column of ${mart.name}. Reviewed columns: ${known}. Record it with cube.review, or for a new cube, among warehouse.columns in cube.draft.`,
      );
    }
    throw invalidInput(
      mart.columns.length === 0
        ? `The dbt project's YAML describes no columns of ${mart.name}, so Dipper can't tell what a cube on it could read. Describe them with dbt.draft first.`
        : `${mart.name} has no column ${name} in the dbt project's YAML (${mart.file}). Its columns are: ${known}. Describe another with dbt.draft.`,
    );
  }
  return found;
}

type Keyed = Omit<Key, "dimension">;

/** The columns named as a key. Throws when one repeats or the mart lacks it. */
export function keyColumnsOf(mart: Mart, asked: string | readonly string[]): readonly string[] {
  const columns = typeof asked === "string" ? [asked] : asked;
  const twice = repeatedColumn(columns);
  if (twice !== undefined) {
    throw invalidInput(`primary_key names ${twice} twice.`);
  }
  columns.forEach((column) => columnOf(mart, column));
  return columns;
}

/** The one column dbt tests as unique and never empty. Throws when none or several are. */
function testedKey(mart: Mart): string {
  const tested = mart.columns.filter((c) => c.unique && c.notNull).map((c) => c.name);
  const [only, ...more] = tested;
  if (only === undefined) {
    throw invalidInput(
      `dbt tests no column of ${mart.name} as unique and never empty. Name the cube's key with primary_key: one column, or the columns that together are different on every row, such as the day and the market of a mart with one row for each day and market. Cube counts it before the cube is published.`,
    );
  }
  if (more.length > 0) {
    throw invalidInput(
      `dbt tests ${tested.join(", ")} as unique and never empty. Name the cube's key with primary_key.`,
    );
  }
  return only;
}

/**
 * The cube's key. Several columns are joined into one value no two rows' values share
 * (joinedKeySql). A row where one of them is empty has no key, which the count of the key then
 * shows, unless dbt tests the columns together and each as never empty.
 */
function keyOf(mart: Mart, draft: CubeDraft, warehouse: Warehouse | undefined): Keyed {
  const columns = keyColumnsOf(mart, draft.primary_key ?? testedKey(mart));
  return {
    column: columns.join(", "),
    columns,
    sql: joinedKeySql(columns),
    count: keySql(columns, warehouse),
    tested: testsKey(mart, columns),
  };
}

/** A member's name in queries. Throws when it isn't one. */
function named(name: string, what: string): string {
  if (!isModelName(name)) {
    throw invalidInput(
      `${name} isn't a name for a ${what}. Give it a name in lowercase letters, digits, and underscores.`,
    );
  }
  return name;
}

/** How a column's type in dbt reads as a dimension's, for a key nobody listed. */
function typeOf(column: MartColumn): string {
  return /int|numeric|decimal|double|float|real/i.test(column.type ?? "") ? "number" : "string";
}

interface Listed {
  readonly dimensions: Dimension[];
  readonly readable: Readable[];
  readonly key: Key;
  /** The mart's columns that hold customer details, by dbt's flag or the draft's. */
  readonly personal: ReadonlySet<string>;
}

interface Placed {
  readonly isKey: boolean;
  /** Where a date column's day begins. */
  readonly zone: DayZone;
}

/** A drafted dimension, with its name, the SQL it reads, and the mart's columns that SQL names. */
interface ReadDimension {
  readonly draft: DimensionDraft;
  readonly name: string;
  readonly sql: string;
  readonly columns: readonly string[];
  /** The dimensions its sql names in braces. */
  readonly refs: readonly string[];
}

/** What a drafted dimension reads. Throws when it gives neither a column nor sql, or both. */
async function readDimension(
  mart: Mart,
  draft: DimensionDraft,
  warehouse: Warehouse | undefined,
): Promise<ReadDimension> {
  const { column, sql, name } = draft;
  if (column !== undefined) {
    if (sql !== undefined) {
      throw invalidInput(`Give the dimension ${draft.title} a column or sql, not both.`);
    }
    columnOf(mart, column);
    return {
      draft,
      name: named(name ?? column.toLowerCase(), "dimension"),
      sql: column,
      columns: [column],
      refs: [],
    };
  }
  if (sql === undefined || name === undefined) {
    throw invalidInput(
      `Give the dimension ${draft.title} a column of the mart, or sql over its columns with a name.`,
    );
  }
  const read = await readExpression(sql, "sql", "dimension", warehouse);
  read.columns.forEach((each) => columnOf(mart, each));
  return { draft, name: named(name, "dimension"), sql, columns: read.columns, refs: read.refs };
}

/** A dimension as a member that names it in braces reads it. */
type Columned = Pick<ReadDimension, "name" | "columns" | "refs">;

/**
 * Every column the members in braces read, through the dimensions they name in turn. Throws when
 * one isn't among the draft's dimensions, or leads back to the member it is read for.
 */
function columnsThroughDimensions(
  dimensions: readonly Columned[],
  refs: readonly string[],
  seen: readonly string[],
): string[] {
  return refs.flatMap((ref) => {
    const next = dimensions.find(({ name }) => name === ref);
    if (next === undefined) {
      throw invalidInput(
        `{${ref}} isn't one of this cube's dimensions. In a new cube, braces name the cube's own dimensions: ${dimensions.map(({ name }) => name).join(", ")}.`,
      );
    }
    if (seen.includes(ref)) {
      throw invalidInput(`${ref} is read from itself.`);
    }
    return [...next.columns, ...columnsThroughDimensions(dimensions, next.refs, [...seen, ref])];
  });
}

/** A dimension's meta: its pii flag, by the draft or dbt, and its aliases. */
function dimensionMeta(mart: Mart, { draft, columns }: ReadDimension): Record<string, unknown> {
  const pii = draft.pii === true || columns.some((c) => columnOf(mart, c).pii === true);
  return {
    ...(pii ? { pii: true } : {}),
    ...(draft.aliases === undefined ? {} : { aliases: draft.aliases }),
  };
}

function dimensionOf(mart: Mart, read: ReadDimension, { isKey, zone }: Placed): Dimension {
  const { draft } = read;
  const own = draft.column === undefined ? undefined : columnOf(mart, draft.column);
  const description = draft.description ?? own?.description;
  const meta = dimensionMeta(mart, read);
  return {
    name: read.name,
    title: draft.title,
    ...(description === undefined ? {} : { description }),
    sql: own !== undefined && draft.type === "time" ? timeSqlOf(own, zone) : read.sql,
    type: draft.type,
    // Cube leaves a primary key out of the members it lists unless it is public.
    ...(isKey ? { primary_key: true, public: true } : {}),
    ...(Object.keys(meta).length === 0 ? {} : { meta }),
  };
}

/** The cube's dimensions, with the key's among them or added, hidden, when no dimension reads it. */
async function listDimensions(mart: Mart, { draft, flagged, zone }: Drafted): Promise<Listed> {
  const key = keyOf(mart, draft, zone.warehouse);
  const [only, ...more] = key.columns;
  const parsed = await Promise.all(
    draft.dimensions.map(async (each) => readDimension(mart, each, zone.warehouse)),
  );
  // A dimension that names others in braces reads their columns too.
  const reads = parsed.map((each) => ({
    ...each,
    columns: [
      ...new Set([...each.columns, ...columnsThroughDimensions(parsed, each.refs, [each.name])]),
    ],
  }));
  const isKey = (read: ReadDimension): boolean => more.length === 0 && read.draft.column === only;
  const dimensions = reads.map((read) =>
    dimensionOf(
      mart,
      read.columns.some((c) => flagged.has(c))
        ? { ...read, draft: { ...read.draft, pii: true } }
        : read,
      { isKey: isKey(read), zone },
    ),
  );
  const readable = reads.map(({ draft: each, name, columns }) => ({
    name,
    title: each.title,
    what: "dimension" as const,
    columns,
    groups: each.groups,
  }));
  const personal = new Set([
    ...flagged,
    ...mart.columns.filter((column) => column.pii === true).map((column) => column.name),
    ...reads.filter(({ draft: each }) => each.pii === true).flatMap(({ columns }) => columns),
  ]);
  const listed = reads.find(isKey);
  if (listed !== undefined) {
    return { dimensions, readable, key: { ...key, dimension: listed.name }, personal };
  }
  const name = named(key.columns.join("_").toLowerCase(), "dimension");
  const hidden = {
    name,
    sql: key.sql,
    // Columns joined read as text, whatever each holds.
    type: only === undefined || more.length > 0 ? "string" : typeOf(columnOf(mart, only)),
    primary_key: true,
    public: false,
  };
  return {
    dimensions: [hidden, ...dimensions],
    readable,
    key: { ...key, dimension: name },
    personal,
  };
}

interface Read {
  readonly short: string;
  readonly columns: readonly string[];
  readonly refs: readonly string[];
}

interface Reading {
  /** The mart's columns that hold customer details. */
  readonly personal: ReadonlySet<string>;
  /** The draft's dimensions, which a metric's filter, or SQL of a type other than number, may name. */
  readonly dimensions: readonly Columned[];
  readonly warehouse: Warehouse | undefined;
}

/** The columns a member reads: its own, once checked, and those of the dimensions it names. */
function allColumns(
  mart: Mart,
  { dimensions }: Reading,
  own: readonly string[],
  refs: readonly string[],
): string[] {
  own.forEach((column) => columnOf(mart, column));
  return [...new Set([...own, ...columnsThroughDimensions(dimensions, refs, [])])];
}

/** What one metric reads. Throws when it names a column the mart lacks or one with customer details. */
async function readMetric(mart: Mart, metric: CubeMetric, reading: Reading): Promise<Read> {
  const short = named(nameOf(metric), "metric");
  const read = await readSql(metric, reading.warehouse);
  const columns = allColumns(mart, reading, read.columns, read.dimensions);
  const refs = read.refs.filter((ref) => !read.dimensions.includes(ref));
  const flagged = columns.filter((column) => reading.personal.has(column));
  if (flagged.length > 0) {
    throw new CommandError(
      "forbidden",
      `${flagged.join(", ")} holds customer details (pii: true), which a metric made in Dipper can't read. Use a hashed key or a count instead.`,
    );
  }
  return { short, columns, refs };
}

/**
 * Every column a metric reads, through the metrics its calculation names. Throws when it names a
 * metric the cube doesn't have, or one that leads back to itself.
 */
function columnsThrough(reads: readonly Read[], metric: Read, seen: readonly string[]): string[] {
  const through = metric.refs.flatMap((ref) => {
    const next = reads.find(({ short }) => short === ref);
    if (next === undefined) {
      throw invalidInput(
        `{${ref}} isn't one of this cube's metrics. A calculation in a new cube names the cube's own metrics: ${reads.map(({ short }) => short).join(", ")}.`,
      );
    }
    if (seen.includes(ref)) {
      throw invalidInput(`${ref} is calculated from itself.`);
    }
    return columnsThrough(reads, next, [...seen, ref]);
  });
  return [...new Set([...metric.columns, ...through])];
}

/** Throws when two members share a name, or two metrics a title. */
function mustDiffer(names: readonly string[], what: string): void {
  const twice = names.find((name, index) => names.indexOf(name) !== index);
  if (twice !== undefined) {
    throw new CommandError(
      "conflict",
      `Two of the cube's ${what} are ${twice}. Each needs its own.`,
    );
  }
}

export interface Drafted {
  /** The cube's name. */
  readonly name: string;
  readonly draft: CubeDraft;
  /** The mart's columns that another cube on it flags as personal data. */
  readonly flagged: ReadonlySet<string>;
  /** Where a date column's day begins. */
  readonly zone: DayZone;
}

/** The cube's members. Throws when the draft doesn't fit the mart. */
export async function membersOf(mart: Mart, drafted: Drafted): Promise<Members> {
  const { name, draft } = drafted;
  if (draft.metrics.length === 0 && draft.dimensions.length === 0) {
    throw invalidInput("A cube needs at least one metric or dimension.");
  }
  const { dimensions, readable, key, personal } = await listDimensions(mart, drafted);
  const reading = {
    personal,
    // Their columns already hold those of the dimensions they name.
    dimensions: readable.map((each) => ({ name: each.name, columns: each.columns, refs: [] })),
    warehouse: drafted.zone.warehouse,
  };
  const reads = await Promise.all(
    draft.metrics.map(async (metric) => readMetric(mart, metric, reading)),
  );
  const metrics = draft.metrics.map((metric, index) => {
    const read = reads[index];
    return {
      name: read?.short ?? "",
      title: metric.title,
      what: "metric" as const,
      columns: read === undefined ? [] : columnsThrough(reads, read, [read.short]),
      groups: metric.groups,
    };
  });
  mustDiffer(
    draft.metrics.map((metric) => metric.title.trim().toLowerCase()),
    "metrics' titles",
  );
  const date = dateOf(draft, readable, dimensions);
  const segments = await segmentsOf(mart, draft, reading);
  mustDiffer(
    [
      ...dimensions.map((each) => String(each["name"])),
      ...metrics.map((m) => m.name),
      ...segments.map((each) => each.name),
    ],
    "members",
  );
  return {
    key,
    dimensions,
    measures: draft.metrics.map((metric) => measureOf({ ...metric, cube: name })),
    segments: draft.segments?.map((segment) => segmentOf({ ...segment, cube: name })) ?? [],
    readable: [...readable, ...metrics, ...segments],
    ...(date === undefined ? {} : { date }),
  };
}

/** The draft's segments as people may query them, with the columns each reads. */
async function segmentsOf(mart: Mart, draft: CubeDraft, reading: Reading): Promise<Readable[]> {
  return Promise.all(
    (draft.segments ?? []).map(async (segment) => {
      const read = await readExpression(segment.sql, "sql", "segment", reading.warehouse);
      const columns = allColumns(mart, reading, read.columns, read.refs);
      if (columns.some((column) => reading.personal.has(column))) {
        throw invalidInput(`The segment ${segment.title} can't read personal data.`);
      }
      return {
        name: named(nameOf(segment), "segment"),
        title: segment.title,
        what: "segment" as const,
        columns,
        groups: segment.groups,
      };
    }),
  );
}

/** The time dimension the draft's date names, by dimension name or unambiguous column name. */
function dateOf(
  draft: CubeDraft,
  readable: readonly Readable[],
  dimensions: readonly Dimension[],
): string | undefined {
  if (draft.date === undefined) {
    return undefined;
  }
  const timeNames = new Set(
    dimensions.filter((each) => each["type"] === "time").map((each) => String(each["name"])),
  );
  if (timeNames.has(draft.date)) {
    return draft.date;
  }
  // A dimension by that very name is the one meant, though it isn't a time.
  const byColumn = readable.some(({ name }) => name === draft.date)
    ? []
    : readable.filter(({ name, columns }) => columns[0] === draft.date && timeNames.has(name));
  const [only, ...more] = byColumn;
  if (only !== undefined && more.length === 0) {
    return only.name;
  }
  if (more.length > 0) {
    const names = byColumn.map(({ name }) => name).join(", ");
    throw invalidInput(
      `More than one time dimension reads ${draft.date} (${names}). Name the time dimension with date.`,
    );
  }
  throw invalidInput(
    `The cube's date is ${draft.date}, so one of its dimensions must be a time dimension by that name.`,
  );
}
