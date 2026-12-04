// What the Data page asks Cube for (concept/interface.md#data-page): a cube's rows, sorted and
// filtered as the person set them. They go through query.run, so the person's groups and the
// personal data rules decide what comes back.
import { counted, formatCount } from "../../data/format.ts";
import type {
  CubeColumn,
  CubeJoin,
  CubeList,
  Filter,
  ListedCube,
  QueryInput,
} from "@dipper/core/browser";

/** How many rows the page shows of a cube. */
const ROWS_SHOWN = 50;

export interface Sort {
  readonly member: string;
  readonly direction: "asc" | "desc";
}

/** A rule a filter checks a column by, in the words the page shows. */
export const RULES = {
  is: { label: "is", operator: "equals" },
  "is-not": { label: "is not", operator: "notEquals" },
  contains: { label: "contains", operator: "contains" },
  "more-than": { label: "is more than", operator: "gt" },
  "at-least": { label: "is at least", operator: "gte" },
  "less-than": { label: "is less than", operator: "lt" },
  "at-most": { label: "is at most", operator: "lte" },
  in: { label: "is in", operator: undefined },
  empty: { label: "is empty", operator: "notSet" },
  "not-empty": { label: "has a value", operator: "set" },
  /** Keeps the rows of one of the cube's segments, which the filter names as its member. */
  segment: { label: "in", operator: undefined },
} as const;
export type Rule = keyof typeof RULES;

const ALWAYS: readonly Rule[] = ["empty", "not-empty"];
const BY_TYPE: Readonly<Record<string, readonly Rule[]>> = {
  number: ["is", "more-than", "at-least", "less-than", "at-most"],
  time: ["in"],
  boolean: ["is"],
};
const TEXT: readonly Rule[] = ["is", "is-not", "contains"];

/** The rules a column of this type can be filtered by. */
export function rulesFor(type: string): readonly Rule[] {
  return [...(BY_TYPE[type] ?? TEXT), ...ALWAYS];
}

/** The date ranges a date column can be filtered to, as Cube reads them. */
export const DATE_RANGES = [
  "last 7 days",
  "last 30 days",
  "last 90 days",
  "this month",
  "last month",
  "this year",
] as const;

/** Whether the rule needs a value: "is empty", "has a value", and a segment don't. */
export const takesValue = (rule: Rule): boolean => !ALWAYS.includes(rule) && rule !== "segment";

export interface RowFilter {
  readonly member: string;
  readonly rule: Rule;
  /** What the rule compares with, as typed. Unread for a rule that takes no value. */
  readonly value: string;
}

/** The segments the filters keep the rows in, by name. */
export const keptSegments = (filters: readonly RowFilter[]): ReadonlySet<string> =>
  new Set(filters.filter(({ rule }) => rule === "segment").map(({ member }) => member));

/** The filters with the segment's rows kept, or no longer kept when they were. */
export function toggleSegment(filters: readonly RowFilter[], segment: string): RowFilter[] {
  const kept = filters.some(({ rule, member }) => rule === "segment" && member === segment);
  return kept
    ? filters.filter(({ rule, member }) => rule !== "segment" || member !== segment)
    : [...filters, { member: segment, rule: "segment", value: "" }];
}

export const dimensionsOf = (columns: readonly CubeColumn[]): CubeColumn[] =>
  columns.filter((column) => column.kind === "dimension");

/** Dimensions that apply to every metric in the cube or view, safe to filter and list together. */
export const sharedDimensionsOf = (columns: readonly CubeColumn[]): CubeColumn[] =>
  columns.filter((column) => column.kind === "dimension" && column.splitsOnly === undefined);

export const metricsOf = (columns: readonly CubeColumn[]): CubeColumn[] =>
  columns.filter((column) => column.kind === "metric");

/**
 * Whether a metric is calculated from other metrics, such as a rate or an average: Cube's `number`
 * type. One row adds nothing to it on its own, and Cube can't write it for ungrouped rows: on
 * Snowflake the query fails outright, and the rows with it.
 */
export const isCalculated = (column: CubeColumn): boolean =>
  column.kind === "metric" && column.calculation?.aggregation === "number";

function sharedDateOf(cube: ListedCube): string | undefined {
  if (cube.date === undefined) {
    return undefined;
  }
  const splitOnly = cube.columns.some(
    (column) => column.name === cube.date && column.splitsOnly !== undefined,
  );
  return splitOnly ? undefined : cube.date;
}

/** The newest rows first, for a cube with a date. Cube's own order otherwise. */
export function defaultSort(cube: ListedCube): Sort | undefined {
  const date = sharedDateOf(cube);
  return date === undefined ? undefined : { member: date, direction: "desc" };
}

/**
 * The filters a cube opens with: its last 30 days, for a cube with a date, so opening it reads a
 * slice of the warehouse's table and not all of it. A person can remove it like any filter.
 */
export function defaultFilters(cube: ListedCube): RowFilter[] {
  const date = sharedDateOf(cube);
  return date === undefined ? [] : [{ member: date, rule: "in", value: "last 30 days" }];
}

/**
 * The filters as Cube takes them: date ranges as time dimensions, segments by name, and the rest
 * as filters.
 */
function filtered(
  filters: readonly RowFilter[],
): Pick<QueryInput, "filters" | "timeDimensions" | "segments"> {
  const dated = filters.filter(({ rule }) => rule === "in");
  const segments = filters.filter(({ rule }) => rule === "segment").map(({ member }) => member);
  const plain = filters.flatMap(({ member, rule, value }): Filter[] => {
    const { operator } = RULES[rule];
    if (operator === undefined) {
      return [];
    }
    return [{ member, operator, ...(takesValue(rule) ? { values: [value] } : {}) }];
  });
  return {
    ...(plain.length === 0 ? {} : { filters: plain }),
    ...(segments.length === 0 ? {} : { segments }),
    ...(dated.length === 0
      ? {}
      : {
          timeDimensions: dated.map(({ member, value }) => ({
            dimension: member,
            dateRange: value,
          })),
        }),
  };
}

export interface Shown {
  readonly sort: Sort | undefined;
  readonly filters: readonly RowFilter[];
}

/**
 * One row for each of the cube's rows, with every dimension and what the row adds to each metric,
 * which Cube sends for an ungrouped row. A metric calculated from other metrics is left out. It counts the rows that match only
 * under a date range, since counting a whole table is the expensive read the page avoids.
 */
export function rowsQuery(cube: ListedCube, { sort, filters }: Shown): QueryInput {
  return {
    ungrouped: true,
    dimensions: sharedDimensionsOf(cube.columns).map((column) => column.name),
    measures: metricsOf(cube.columns)
      .filter((column) => !isCalculated(column))
      .map((column) => column.name),
    ...filtered(filters),
    ...(sort === undefined ? {} : { order: [[sort.member, sort.direction]] }),
    limit: ROWS_SHOWN,
    ...(filters.some(({ rule }) => rule === "in") ? { total: true } : {}),
  };
}

/** A filter in words, such as "Sales channel is web" or "In Returning customers". */
export function filterText(filter: RowFilter, cube: ListedCube): string {
  if (filter.rule === "segment") {
    const segment = cube.segments.find(({ name }) => name === filter.member);
    return `In ${segment?.title ?? filter.member}`;
  }
  const column = cube.columns.find(({ name }) => name === filter.member);
  const words = [column?.title ?? filter.member, RULES[filter.rule].label];
  return takesValue(filter.rule) ? [...words, filter.value].join(" ") : words.join(" ");
}

const ENDS = {
  date: { desc: "Newest", asc: "Oldest" },
  other: { desc: "Top", asc: "Bottom" },
} as const;

/** Such as "50 of 20,163 rows", or "50 rows" when the rows that match weren't counted. */
function countText(shown: number, total: number | undefined): string {
  return total === undefined
    ? counted(shown, "row")
    : `${formatCount(shown)} of ${counted(total, "row")}`;
}

/** The rows that match, where they are known: counted, or all on screen when fewer than a page. */
function totalOf({ shown, total }: Counts): number | undefined {
  return shown < ROWS_SHOWN ? Math.max(shown, total ?? 0) : total;
}

/** Which end of the sort the rows are, such as "Newest 50 rows" or "Top 50 rows by Sales channel". */
function sortedLine(cube: ListedCube, sort: Sort, count: string): string {
  const byDate = sort.member === cube.date;
  const line = `${ENDS[byDate ? "date" : "other"][sort.direction]} ${count}`;
  const title = cube.columns.find(({ name }) => name === sort.member)?.title ?? sort.member;
  return byDate ? line : `${line} by ${title}`;
}

/** Which rows the page shows, such as "Newest 50 of 20,163 rows" or "50 rows". */
export function rowsLine(cube: ListedCube, sort: Sort | undefined, counts: Counts): string {
  const total = totalOf(counts);
  if (total !== undefined && counts.shown >= total) {
    return total === 0 ? "No rows" : `All ${countText(total, undefined)}`;
  }
  const count = countText(counts.shown, total);
  return sort === undefined ? count : sortedLine(cube, sort, count);
}

interface Counts {
  readonly shown: number;
  /** How many rows match in all, where the query counted them. */
  readonly total: number | undefined;
}

/** A cube's page, such as /data/orders. */
export const cubePath = (cube: string): string => `/data/${encodeURIComponent(cube)}`;

/** The cubes whose title, or one of whose columns' titles, has the words. All when there are none. */
export function matching(cubes: readonly ListedCube[], words: string): ListedCube[] {
  const sought = words.trim().toLowerCase();
  return cubes.filter(
    (cube) =>
      sought === "" ||
      cube.title.toLowerCase().includes(sought) ||
      cube.columns.some((column) => column.title.toLowerCase().includes(sought)),
  );
}

/** A cube joined to the one on screen, either way round. */
export interface Joined {
  readonly cube: ListedCube;
  /** How many of the other cube's rows each row on screen matches, from this cube's side. */
  readonly relationship: CubeJoin["relationship"];
  /** Whether the join is the other cube's: a query reads this cube's columns with its own. */
  readonly theirs: boolean;
}

const INVERSE: Readonly<Record<CubeJoin["relationship"], CubeJoin["relationship"]>> = {
  one_to_one: "one_to_one",
  one_to_many: "many_to_one",
  many_to_one: "one_to_many",
};

/** The cubes this one joins, then the cubes that join it, each once, in the list's order. */
export function joinedTo(cube: ListedCube, list: CubeList): Joined[] {
  const named = new Map(list.cubes.map((each) => [each.name, each]));
  const own = cube.joins.flatMap(({ cube: name, relationship }): Joined[] => {
    const other = named.get(name);
    return other === undefined ? [] : [{ cube: other, relationship, theirs: false }];
  });
  const seen = new Set(own.map((joined) => joined.cube.name));
  const theirs = list.cubes.flatMap((other): Joined[] => {
    const join = other.joins.find((each) => each.cube === cube.name);
    return join === undefined || seen.has(other.name) || other.name === cube.name
      ? []
      : [{ cube: other, relationship: INVERSE[join.relationship], theirs: true }];
  });
  return [...own, ...theirs];
}

const RELATIONSHIP_WORDS: Readonly<Record<CubeJoin["relationship"], string>> = {
  one_to_one: "One row to one",
  one_to_many: "One row to many",
  many_to_one: "Many rows to one",
};

/** Such as "Many rows to one", from the side of the cube on screen. */
export const relationshipText = (relationship: CubeJoin["relationship"]): string =>
  RELATIONSHIP_WORDS[relationship];

/** Matches titles, descriptions, and query names of columns and segments, or titles of joins. */
export function findColumns(
  cube: ListedCube,
  joined: readonly Joined[],
  words: string,
): Pick<ListedCube, "columns" | "segments"> & { joined: readonly Joined[]; none: boolean } {
  const wanted = words.trim().toLowerCase();
  if (wanted === "") {
    return { columns: cube.columns, segments: cube.segments, joined, none: false };
  }
  const has = (...texts: (string | undefined)[]): boolean =>
    texts.some((text) => text?.toLowerCase().includes(wanted) === true);
  const columns = cube.columns.filter((column) =>
    has(column.title, column.description, column.name),
  );
  const segments = cube.segments.filter((segment) =>
    has(segment.title, segment.description, segment.name),
  );
  const joins = joined.filter((each) => has(each.cube.title));
  return {
    columns,
    segments,
    joined: joins,
    none: columns.length + segments.length + joins.length === 0,
  };
}
