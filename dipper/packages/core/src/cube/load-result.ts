// Check a Cube /load reply and map its columns to the order and types Dipper presents.
import Type, { type Static } from "typebox";
import { Compile } from "typebox/compile";
import { CommandError } from "../errors.ts";
import { displayFor } from "./personal.ts";
import { type Cell, ColumnType, type Column, type CubeQuery, QueryResult } from "./schema.ts";
import { said } from "../failure-words.ts";

/**
 * Columns and rows as Cube sent them, before Dipper knows whether rows were left out, with the
 * query's total when it asked for one.
 */
export type Loaded = Omit<QueryResult, "truncated"> & { readonly total?: number };

/** What the model says about each measure that its columns carry: its aggregation, direction, and sign. */
export type MeasureFact = Pick<Column, "aggType" | "better" | "negative">;

export interface ResultFacts {
  readonly measures: ReadonlyMap<string, MeasureFact>;
  /** The members whose values the caller may not see (cube/personal.ts). */
  readonly personal: ReadonlySet<string>;
}

// What Dipper reads from Cube's /load response. Other fields are ignored.
const Annotation = Type.Record(
  Type.String(),
  Type.Object({
    title: Type.String(),
    shortTitle: Type.Optional(Type.String()),
    type: ColumnType,
    /** A named format such as currency. Cube also allows custom formats, which Dipper ignores. */
    format: Type.Optional(Type.Unknown()),
    granularity: Type.Optional(Type.Unknown()),
  }),
);

const header = Compile(
  Type.Object({
    annotation: Type.Object({
      measures: Annotation,
      dimensions: Annotation,
      timeDimensions: Annotation,
    }),
    total: QueryResult.properties.total,
  }),
);
// Compile once. SQL can read a million rows and every cell needs checking.
const data = Compile(Type.Object({ data: QueryResult.properties.rows }));

function invalidReply(): CommandError {
  return new CommandError("upstream", said("cubeUnreadable"));
}

/** The native reader and the usual reader must agree on the same columns on every page. */
export function loadHeader(
  body: unknown,
  query: CubeQuery,
  facts: ResultFacts["measures"],
): Omit<Loaded, "rows"> | undefined {
  if (!header.Check(body)) {
    return undefined;
  }
  const { measures, dimensions, timeDimensions } = body.annotation;
  const times = query.timeDimensions?.flatMap(({ dimension, granularity }) =>
    granularity === undefined ? [] : [`${dimension}.${granularity}`],
  );
  // Cube also returns each time dimension without its granularity, as a copy. Skip the copy.
  const columns = [
    ...inQueryOrder(dimensions, query.dimensions),
    ...inQueryOrder(timeDimensions, times).filter(([, a]) => a.granularity !== undefined),
    ...inQueryOrder(measures, query.measures),
  ].map(([name, annotation]) => toColumn(name, annotation, facts.get(name)));
  return body.total === undefined ? { columns } : { columns, total: body.total };
}

export function loadResult(body: unknown, query: CubeQuery, facts: ResultFacts): Loaded {
  const checked = loadHeader(body, query, facts.measures);
  if (checked === undefined || !data.Check(body)) {
    throw invalidReply();
  }
  const { columns } = checked;
  // Prepare the shape and masking once per response. Copying the shape gives each name an
  // own property without allocating a key-value pair for every cell.
  const empty = Object.fromEntries<Static<typeof Cell>>(columns.map(({ name }) => [name, null]));
  const fields = columns.map(({ name, type }) => ({
    name,
    type,
    display: displayFor(name, facts.personal),
  }));
  const rows = body.data.map((row) => {
    const result = { ...empty };
    for (const { name, type, display } of fields) {
      const value = Object.hasOwn(row, name) ? row[name] : null;
      result[name] = display(typed(value ?? null, type));
    }
    return result;
  });
  return { ...checked, rows };
}

function toColumn(
  name: string,
  annotation: Static<typeof Annotation>[string],
  facts: MeasureFact = {},
): Column {
  const { title, shortTitle, type, format } = annotation;
  return {
    name,
    title,
    ...(shortTitle === undefined ? {} : { shortTitle }),
    type,
    ...(typeof format === "string" ? { format } : {}),
    ...facts,
  };
}

/** Cube's annotation order varies between runs, so columns follow the query's order instead. */
function inQueryOrder<T>(
  annotation: Readonly<Record<string, T>>,
  names: readonly string[] = [],
): [string, T][] {
  const entries = Object.entries(annotation);
  if (entries.length < 2 || names.length === 0) {
    return entries;
  }
  const remaining = new Map(entries);
  const ordered: [string, T][] = [];
  for (const name of names) {
    const value = remaining.get(name);
    if (value !== undefined) {
      ordered.push([name, value]);
      remaining.delete(name);
    }
  }
  return [...ordered, ...remaining];
}

/**
 * Cube sends numbers as strings, and a missing one as null. Dipper's results hold JavaScript
 * numbers, so a value with more than about 15 significant digits loses its last ones here.
 * A blank or infinite string is refused: Number() would read a blank as 0.
 */
function typed(value: Static<typeof Cell>, type: Static<typeof ColumnType>): Static<typeof Cell> {
  if (type !== "number" || typeof value !== "string") {
    return value;
  }
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number)) {
    throw new CommandError("upstream", `Cube sent "${value}" for a number column.`);
  }
  return number;
}
