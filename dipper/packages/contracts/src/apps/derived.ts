// What a derived dataset reads (concept/datasets.md#derived-datasets): the datasets declared above it,
// as the tables of its SQL or its function, and the app's inputs, as parameters. No DuckDB and no Node modules here, so
// the browser's DuckDB can share it.
import { pieceAt } from "../sql/scan.ts";
import type { SqlParameter, SqlParameters } from "../sql/parameter.ts";
import type { Resolved } from "../dates/resolve.ts";
import {
  type FilterChoice,
  inputRefProblem,
  isDerived,
  isPython,
  writeRef,
  parseRef,
  type Dataset,
  type FunctionDataset,
  type Input,
  type PythonDataset,
} from "./schema.ts";

type Datasets = Readonly<Record<string, Dataset>>;
type Inputs = Readonly<Record<string, Input>>;

/** An input the SQL reads, such as $channel or $range.start, and where the SQL names it. */
interface InputRef {
  /** The input's name, in lowercase, since DuckDB ignores case in a parameter's name. */
  readonly name: string;
  /** What follows the name after a dot. Only start and end mean anything. */
  readonly bound?: string | undefined;
  readonly from: number;
  readonly to: number;
}

interface SqlReads {
  /** Every word and quoted name outside text and comments, in lowercase, as DuckDB compares names. */
  readonly names: ReadonlySet<string>;
  readonly inputs: readonly InputRef[];
}

/** A dot and a word right after a parameter, such as the .start of $range.start. */
const BOUND = /\.([\p{L}_][\p{L}\p{N}_]*)/uy;

/** The names and the inputs the SQL reads, leaving out text, quoted text, and comments. */
function sqlReads(sql: string): SqlReads {
  const names = new Set<string>();
  const inputs: InputRef[] = [];
  let at = 0;
  while (at < sql.length) {
    const { end, parameter, name } = pieceAt(sql, at);
    if (name !== undefined) {
      names.add(name.toLowerCase());
    }
    if (parameter === undefined) {
      at = end;
      continue;
    }
    BOUND.lastIndex = end;
    const bound = BOUND.exec(sql);
    const to = end + (bound?.[0].length ?? 0);
    inputs.push({
      name: parameter.toLowerCase(),
      bound: bound?.[1]?.toLowerCase(),
      from: at,
      to,
    });
    at = to;
  }
  return { names, inputs };
}

function datasetAt(datasets: Datasets, name: string): Dataset | undefined {
  return Object.hasOwn(datasets, name) ? datasets[name] : undefined;
}

function derivedAt(datasets: Datasets, name: string) {
  const dataset = datasetAt(datasets, name);
  return dataset === undefined || !isDerived(dataset)
    ? undefined
    : { dataset, index: Object.keys(datasets).indexOf(name) };
}

/**
 * The datasets a derived dataset reads as tables: those declared above it that its SQL names, or
 * that its function gets. None for a Cube dataset. Only these are loaded, so the graph of datasets has no cycle.
 */
export function upstreamsOf(datasets: Datasets, name: string): string[] {
  return upstreamTables(datasets, name).map((table) => table.source);
}
export function upstreamTables(
  datasets: Datasets,
  name: string,
): { alias: string; source: string }[] {
  const derived = derivedAt(datasets, name);
  if (derived === undefined) {
    return [];
  }
  const { dataset, index } = derived;
  const earlier = Object.keys(datasets).slice(0, index);
  if (dataset.source === "warehouse") {
    return [];
  }
  if (isPython(dataset)) {
    return Object.entries(dataset.tables)
      .filter(([, source]) => earlier.includes(source))
      .map(([alias, source]) => ({ alias, source }));
  }
  const { sources = {} } = dataset;
  const { names } = sqlReads(dataset.sql);
  return earlier
    .filter((above) => names.has(above.toLowerCase()))
    .map((alias) => ({
      alias,
      source:
        Object.hasOwn(sources, alias) && earlier.includes(sources[alias] ?? "")
          ? (sources[alias] ?? alias)
          : alias,
    }));
}

/** The dataset itself and its upstreams, in depth-first order, each once. */
export function* walkDatasets(
  datasets: Datasets,
  root: string,
): Generator<readonly [string, Dataset]> {
  const seen = new Set<string>();
  const pending = [root];
  while (pending.length > 0) {
    const name = pending.pop();
    if (name === undefined || seen.has(name)) {
      continue;
    }
    const dataset = datasetAt(datasets, name);
    if (dataset === undefined) {
      continue;
    }
    seen.add(name);
    yield [name, dataset];
    // The stack visits the earliest declared upstream first.
    for (const upstream of upstreamsOf(datasets, name).reverse()) {
      pending.push(upstream);
    }
  }
}

/** Whether the dataset says `compare: true` itself. */
export const comparesItself = (dataset: Dataset | undefined): boolean =>
  dataset !== undefined && "compare" in dataset && dataset.compare;

/**
 * Whether a dataset run by itself fetches the comparison period: it says `compare: true`, or it is
 * derived and a dataset it reads compares. A derived dataset that compares has every dataset it
 * reads fetch the comparison too, so one period is never joined with another.
 */
export function compares(datasets: Datasets, name: string): boolean {
  for (const [, dataset] of walkDatasets(datasets, name)) {
    if (comparesItself(dataset)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether the dataset is SQL that reads no other, so its rows are values written into it. Only a
 * slide deck has one, for a chart or a table that holds numbers of its own.
 */
export function holdsValues(datasets: Datasets, name: string): boolean {
  return (
    datasetAt(datasets, name)?.source === "derived" && upstreamsOf(datasets, name).length === 0
  );
}

/**
 * Whether Python, the warehouse's own tables or values typed into SQL gave any of its rows, so they
 * are not governed.
 */
export function isUngoverned(datasets: Datasets, name: string): boolean {
  for (const [each, dataset] of walkDatasets(datasets, name)) {
    if (isPython(dataset) || dataset.source === "warehouse" || holdsValues(datasets, each)) {
      return true;
    }
  }
  return false;
}

/**
 * The Python and warehouse datasets behind this one that no `how` explains. A dataset's own sentence
 * covers the ones it reads.
 */
export function unexplained(datasets: Datasets, name: string): string[] {
  const dataset = datasetAt(datasets, name);
  if (dataset === undefined || !isDerived(dataset) || dataset.how !== undefined) {
    return [];
  }
  return dataset.source === "derived"
    ? [...new Set(upstreamsOf(datasets, name).flatMap((above) => unexplained(datasets, above)))]
    : [name];
}

/** Whether a date range limits a dataset, from an input or fixed: its own, or one it reads through. */
export function readsDateRange(datasets: Datasets, name: string): boolean {
  for (const [, dataset] of walkDatasets(datasets, name)) {
    if (!isDerived(dataset) && dataset.timeDimension?.dateRange !== undefined) {
      return true;
    }
  }
  return false;
}

/** The app's inputs a derived dataset's own SQL reads, each once. Its upstreams read their own. */
export function sqlInputs(sql: string): string[] {
  return [...new Set(sqlReads(sql).inputs.map((input) => input.name))];
}

/** Each argument that is an input, such as $horizon, with the input it names. */
function paramRefs(dataset: FunctionDataset | PythonDataset) {
  const params = dataset.source === "function" ? (dataset.params ?? {}) : {};
  return Object.entries(params).flatMap(([argument, value]) => {
    const ref = parseRef(value);
    return ref === undefined ? [] : [{ argument, ref }];
  });
}

/** The app's inputs a function dataset's own arguments read, each once. */
export function functionInputs(dataset: FunctionDataset | PythonDataset): string[] {
  return [...new Set(paramRefs(dataset).map(({ ref }) => ref.name))];
}

/**
 * The function's arguments besides its tables, with each input's value in place of its name. An
 * input without a value is left out, so the function's own default holds.
 */
export function functionParams(
  dataset: FunctionDataset,
  inputs: Inputs,
  values: Readonly<Record<string, Value>>,
): Record<string, unknown> {
  const read = new Map(
    paramRefs(dataset).map(({ argument, ref }) => {
      const value = Object.hasOwn(values, ref.name) ? (values[ref.name] ?? null) : null;
      return [argument, parameterOf(inputOf(inputs, ref.name)?.type, ref.bound, value)?.value];
    }),
  );
  return Object.fromEntries(
    Object.entries(dataset.params ?? {}).flatMap(([argument, value]) => {
      const given = read.has(argument) ? (read.get(argument) ?? undefined) : value;
      return given === undefined ? [] : [[argument, given]];
    }),
  );
}

function functionProblems(
  name: string,
  { dataset, index }: { readonly dataset: FunctionDataset | PythonDataset; readonly index: number },
  datasets: Datasets,
  inputs: Inputs,
): string[] {
  const earlier = Object.keys(datasets).slice(0, index);
  const tables = Object.entries(dataset.tables)
    .filter(([, source]) => !earlier.includes(source))
    .map(
      ([argument, source]) =>
        `Dataset ${name} gives its function ${source} as ${argument}, and no dataset above it has that name. In tables, name a dataset declared above ${name}.`,
    );
  const refs = paramRefs(dataset).flatMap(({ argument, ref }) => {
    const problem = refProblem(ref, inputs);
    return problem === undefined
      ? []
      : [`Dataset ${name}'s ${argument} is ${writeRef(ref)}, which ${problem}.`];
  });
  return [...tables, ...refs];
}

/** What is wrong with an input that SQL or a function reads, as the end of a sentence about it. */
function refProblem(ref: Pick<InputRef, "name" | "bound">, inputs: Inputs): string | undefined {
  const input = inputOf(inputs, ref.name);
  return input?.type === "select" && input.multiple === true
    ? "takes several values and can only be used in a Cube dataset filter"
    : inputRefProblem(ref, inputs);
}

function sourceProblems(
  name: string,
  sources: Readonly<Record<string, string>>,
  names: ReadonlySet<string>,
  earlier: readonly string[],
): string[] {
  return Object.entries(sources).flatMap(([alias, source]) =>
    names.has(alias) && earlier.includes(alias) && earlier.includes(source)
      ? []
      : [`Dataset ${name} must map a SQL table to an earlier dataset.`],
  );
}

/**
 * Why a derived dataset can't run, as sentences for the app's author. `values` allows SQL that reads
 * no dataset (holdsValues).
 */
export function derivedProblems(
  name: string,
  datasets: Datasets,
  inputs: Inputs,
  { values = false }: { readonly values?: boolean } = {},
): string[] {
  const derived = derivedAt(datasets, name);
  if (derived === undefined) {
    return [];
  }
  const { dataset } = derived;
  if (dataset.source === "warehouse") {
    return [];
  }
  if (isPython(dataset)) {
    return functionProblems(name, { dataset, index: derived.index }, datasets, inputs);
  }
  const reads = sqlReads(dataset.sql);
  const declared = Object.keys(datasets);
  const earlier = declared.slice(0, derived.index);
  const below = declared
    .slice(derived.index)
    .filter((other) => reads.names.has(other.toLowerCase()));
  const problems = below.map((other) =>
    other === name
      ? `Dataset ${name}'s SQL names ${name}, its own name. Rename the dataset, or the column or alias in the SQL.`
      : `Dataset ${name}'s SQL names ${other}, which is declared below it. A derived dataset reads only datasets declared above it; move ${other} up, or rename the column or alias in the SQL.`,
  );
  if (!values && below.length === 0 && !earlier.some((n) => reads.names.has(n.toLowerCase()))) {
    problems.push(
      `Dataset ${name} is derived, so its SQL needs to read a dataset declared above it, by its name.`,
    );
  }
  problems.push(...sourceProblems(name, dataset.sources ?? {}, reads.names, earlier));
  return [...problems, ...inputProblems(name, reads.inputs, inputs)];
}

/** What is wrong with the inputs the SQL names, each said once. */
function inputProblems(
  name: string,
  named: ReturnType<typeof sqlReads>["inputs"],
  inputs: Inputs,
): string[] {
  const refs = new Map(named.map((ref) => [writeRef(ref), ref]));
  return [...refs].flatMap(([text, ref]) => {
    const problem = refProblem(ref, inputs);
    return problem === undefined ? [] : [`Dataset ${name}'s SQL reads ${text}, which ${problem}.`];
  });
}

function inputOf(inputs: Inputs, name: string): Input | undefined {
  return Object.hasOwn(inputs, name) ? inputs[name] : undefined;
}

/** A parameter of the prepared SQL, and the input, or the bound of a date range, it holds. */
interface Reading {
  readonly parameter: string;
  readonly input: string;
  readonly bound?: "start" | "end";
}

export interface PreparedSql {
  /** The SQL with each input written as a plain parameter, such as $range_start. */
  readonly sql: string;
  readonly reads: readonly Reading[];
}

/**
 * The SQL as DuckDB takes it. DuckDB reads $range.start as the parameter range and then a field
 * of it, so each bound gets a parameter of its own, under a name no input has. Text, quoted
 * names, and comments are left as they are.
 */
export function prepareSql(sql: string, inputs: Inputs): PreparedSql {
  const taken = new Set(Object.keys(inputs).map((name) => name.toLowerCase()));
  const reads = new Map<string, Reading>();
  let out = "";
  let at = 0;
  for (const ref of sqlReads(sql).inputs) {
    const reading = reads.get(writeRef(ref)) ?? readingOf(ref, taken);
    reads.set(writeRef(ref), reading);
    out += `${sql.slice(at, ref.from)}$${reading.parameter}`;
    // A bound that is neither start nor end stays in the SQL, for DuckDB to refuse.
    at = reading.bound === undefined ? ref.from + 1 + ref.name.length : ref.to;
  }
  return { sql: out + sql.slice(at), reads: [...reads.values()] };
}

/** The parameter for a ref the SQL hasn't named before. `taken` gains its name. */
function readingOf(ref: InputRef, taken: Set<string>): Reading {
  if (ref.bound !== "start" && ref.bound !== "end") {
    return { parameter: ref.name, input: ref.name };
  }
  let parameter = `${ref.name}_${ref.bound}`;
  while (taken.has(parameter)) {
    parameter += "_";
  }
  taken.add(parameter);
  return { parameter, input: ref.name, bound: ref.bound };
}

/** An input's value with its dates worked out, as query.ts's ResolvedValue. */
type Value = FilterChoice | Resolved | string | string[] | number | null;

/**
 * The prepared SQL's parameters, each with its input's type: a select is text, a number is a
 * number, and a date range's start and end are dates. An input without a value is a typed null.
 */
export function sqlParameters(
  prepared: PreparedSql,
  inputs: Inputs,
  values: Readonly<Record<string, Value>>,
): SqlParameters {
  const parameters: Record<string, SqlParameter> = {};
  for (const reading of prepared.reads) {
    const { input } = reading;
    const value = Object.hasOwn(values, input) ? (values[input] ?? null) : null;
    const parameter = parameterOf(inputOf(inputs, input)?.type, reading.bound, value);
    if (parameter !== undefined) {
      parameters[reading.parameter] = parameter;
    }
  }
  return parameters;
}

/** Nothing for a ref the app's checks refuse, so the SQL fails on a parameter without a value. */
function parameterOf(
  type: Input["type"] | undefined,
  bound: Reading["bound"],
  value: Value,
): SqlParameter | undefined {
  if (type === "select") {
    return { type: "string", value: typeof value === "string" ? value : null };
  }
  if (type === "number") {
    return { type: "number", value: typeof value === "number" ? value : null };
  }
  if (type !== "date_range" || bound === undefined) {
    return undefined;
  }
  const dates = resolvedDate(value);
  return { type: "date", value: dates === null ? null : boundsOf(dates)[bound] };
}

function resolvedDate(value: Value) {
  return typeof value === "object" && value !== null && "match" in value ? value : null;
}

/**
 * `$range.start` and `$range.end`: the first day, and the day after the last, or null for an open
 * end. Exclusions and checks for empty dates have neither.
 */
export function boundsOf(dates: Resolved): { start: string | null; end: string | null } {
  if (dates.match !== "in") {
    return { start: null, end: null };
  }
  return { start: dates.spans[0]?.start ?? null, end: dates.spans.at(-1)?.end ?? null };
}

/** The words that start another part of a query than its tables, where a comma is between other things. */
const ENDS_TABLES = new Set(
  "with select where group having order limit offset qualify window union intersect except".split(
    " ",
  ),
);

function renameTableToken(
  raw: string,
  lower: string,
  datasetRenames: ReadonlyMap<string, string>,
): string {
  const renamed = datasetRenames.get(lower);
  if (renamed === undefined) {
    return raw;
  }
  return raw.startsWith('"') ? `"${renamed}"` : renamed;
}

function isCommentOrSpace(raw: string): boolean {
  return raw.trim() === "" || raw.startsWith("--") || raw.startsWith("/*");
}

/**
 * The names one SELECT gives its tables: true for a renamed dataset under its own name, false for
 * an alias or a WITH query that only has the same name. A query inside another sees the outer names.
 */
interface SqlScope {
  readonly renames: Map<string, boolean>;
  readonly outer?: SqlScope | undefined;
}

/** What is between one pair of parentheses, or outside them all. */
interface SqlLevel {
  scope: SqlScope;
  /** The WITH queries read so far, which hide a dataset of the same name from what comes after. */
  readonly withQueries: Set<string>;
  /** The WITH query being read. Its own SQL still sees the dataset. */
  withQuery?: string | undefined;
  /** Whether it is between a WITH and its SELECT, where a comma comes before another WITH query. */
  inWith?: boolean;
  /** Whether it is in the tables of a FROM, where a comma comes before another table. */
  inTables: boolean;
  /** Whether it is a query, by its first word or a SELECT. The FROM in extract(year FROM day) names no table. */
  isQuery?: boolean;
}

interface SqlRewriteState {
  expectTable: boolean;
  /** Whether the last piece named a table, so that a name right after it is its alias. */
  afterTable: boolean;
  prevToken: string;
  /** The levels the piece is in, outermost first. */
  readonly levels: SqlLevel[];
}

const newScope = (outer?: SqlScope): SqlScope => ({ renames: new Map(), outer });

const newLevel = (): SqlLevel => ({
  inTables: false,
  scope: newScope(),
  withQueries: new Set(),
});

/** Adds the WITH query being read to those that hide a dataset, once its SQL has closed. */
function endWithQuery(lower: string, state: SqlRewriteState, level: SqlLevel): void {
  // The parenthesis before AS closes the WITH query's columns. Any other closes its SQL.
  if (level.withQuery !== undefined && state.prevToken === ")" && lower !== "as") {
    level.withQueries.add(level.withQuery);
    level.withQuery = undefined;
  }
}

/** Notes where the piece starts a query, another SELECT of it, or the part after a WITH query. */
function readLevel(lower: string, state: SqlRewriteState, level: SqlLevel): void {
  // A SELECT makes it one wherever it is, as after (SELECT ...) UNION ALL.
  const isQuery = lower === "select" || (level.isQuery ?? /^(?:with|from)$/u.test(lower));
  if ((isQuery && level.isQuery !== true) || /^(?:union|intersect|except)$/u.test(lower)) {
    level.scope = newScope(state.levels.at(-2)?.scope);
  }
  level.isQuery = isQuery;
  if (/^(?:with|select|from)$/u.test(lower)) {
    level.inWith = lower === "with";
  }
  endWithQuery(lower, state, level);
}

/** Reads a word that could be a keyword. True when it is one that says where tables are. */
function readKeyword(lower: string, state: SqlRewriteState, level: SqlLevel): boolean {
  // IS DISTINCT FROM compares two values.
  if (lower === "from" && level.isQuery === true && state.prevToken !== "distinct") {
    level.inTables = true;
    state.expectTable = true;
    return true;
  }
  if (lower === "join") {
    state.expectTable = true;
    return true;
  }
  if (ENDS_TABLES.has(lower)) {
    level.inTables = false;
    state.expectTable = false;
    return true;
  }
  return false;
}

/** Reads a character between names, such as a parenthesis or a comma. */
function readMark(raw: string, state: SqlRewriteState, { scope }: SqlLevel): void {
  if (raw === "(") {
    // FROM (a JOIN b) holds tables. Any other parenthesis may hold a query of its own.
    state.levels.push({ inTables: state.expectTable, scope, withQueries: new Set() });
    return;
  }
  if (raw === ")" && state.levels.length > 1) {
    state.levels.pop();
  }
  state.expectTable = raw === "," && state.levels.at(-1)?.inTables === true;
}

/** A name before a table's column. What it stands for can come later, in its SELECT's tables. */
interface Qualifier {
  readonly raw: string;
  readonly lower: string;
  readonly scope: SqlScope;
}

function renameQualifier(
  { raw, lower, scope }: Qualifier,
  datasetRenames: ReadonlyMap<string, string>,
): string {
  let at: SqlScope | undefined = scope;
  while (at !== undefined && !at.renames.has(lower)) {
    at = at.outer;
  }
  return at?.renames.get(lower) === false ? raw : renameTableToken(raw, lower, datasetRenames);
}

/** Reads a name that is neither a table nor before a column: a WITH query's, an alias, or a column. */
function readOtherName(lower: string, state: SqlRewriteState, level: SqlLevel): void {
  const { prevToken, afterTable } = state;
  if (level.inWith === true && /^(?:with|recursive|,)$/u.test(prevToken)) {
    level.withQuery = lower;
    if (prevToken === "recursive") {
      level.withQueries.add(lower);
    }
  } else if (level.inTables && (afterTable || prevToken === "as" || prevToken === ")")) {
    level.scope.renames.set(lower, false);
  }
}

/** Reads a name, and renames it where it is a dataset, or comes before a dataset's column. */
function renameName(
  raw: string,
  lower: string,
  place: {
    readonly state: SqlRewriteState;
    readonly level: SqlLevel;
    readonly qualifies: boolean;
    readonly datasetRenames: ReadonlyMap<string, string>;
  },
): string | Qualifier {
  const { state, level, qualifies, datasetRenames } = place;
  const { renames } = level.scope;
  const isTable = state.expectTable;
  state.expectTable = false;
  if (isTable) {
    state.afterTable = true;
    const isDataset = !state.levels.some(({ withQueries }) => withQueries.has(lower));
    renames.set(lower, renames.get(lower) ?? isDataset);
    return isDataset ? renameTableToken(raw, lower, datasetRenames) : raw;
  }
  if (qualifies && state.prevToken !== ".") {
    return { raw, lower, scope: level.scope };
  }
  readOtherName(lower, state, level);
  state.afterTable = false;
  return raw;
}

function rewriteSqlPiece(
  sql: string,
  at: number,
  state: SqlRewriteState,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): { readonly text: string | Qualifier; readonly end: number } {
  const { end, parameter, name } = pieceAt(sql, at);
  const raw = sql.slice(at, end);
  if (isCommentOrSpace(raw)) {
    return { text: raw, end };
  }
  let text: string | Qualifier = raw;
  const level = state.levels.at(-1) ?? newLevel();
  readLevel(raw.toLowerCase(), state, level);
  if (parameter !== undefined) {
    const next = inputRenames.get(parameter.toLowerCase());
    text = next === undefined ? raw : `$${next}`;
    state.expectTable = false;
  } else if (name === undefined) {
    readMark(raw, state, level);
  } else {
    const lower = name.toLowerCase();
    if (raw.startsWith('"') || !readKeyword(lower, state, level)) {
      text = renameName(raw, lower, { state, level, qualifies: sql[end] === ".", datasetRenames });
    }
  }
  state.prevToken = raw.toLowerCase();
  return { text, end };
}

/**
 * Rewrites `$input` parameters and `FROM`/`JOIN` (or `table.col` qualifier) dataset references in
 * derived SQL while leaving string literals, comments, and aliases untouched.
 */
export function rewriteDerivedSql(
  sql: string,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): string {
  if (inputRenames.size === 0 && datasetRenames.size === 0) {
    return sql;
  }
  const out: (string | Qualifier)[] = [];
  const state: SqlRewriteState = {
    expectTable: false,
    afterTable: false,
    prevToken: "",
    levels: [newLevel()],
  };
  let at = 0;
  while (at < sql.length) {
    const step = rewriteSqlPiece(sql, at, state, inputRenames, datasetRenames);
    out.push(step.text);
    at = step.end;
  }
  return out
    .map((text) => (typeof text === "string" ? text : renameQualifier(text, datasetRenames)))
    .join("");
}
