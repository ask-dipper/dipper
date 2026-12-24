// What a derived dataset's SQL reads (concept/datasets.md#derived-datasets): the datasets declared
// above it, as tables, and the app's inputs, as parameters. No DuckDB and no Node modules here, so
// the browser's DuckDB can share it.
import { pieceAt } from "../sql/scan.ts";
import type { SqlParameter, SqlParameters } from "../sql/parameter.ts";
import type { Resolved } from "../dates/resolve.ts";
import {
  type FilterChoice,
  inputRefProblem,
  isDerived,
  writeRef,
  type Dataset,
  type Input,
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
    : {
        sql: dataset.sql,
        sources: dataset.sources ?? {},
        index: Object.keys(datasets).indexOf(name),
      };
}

/**
 * The datasets a derived dataset reads as tables: those declared above it that its SQL names.
 * None for a Cube dataset. Only these are loaded, so the graph of datasets has no cycle.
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
  const { sources } = derived;
  const { names } = sqlReads(derived.sql);
  const earlier = Object.keys(datasets).slice(0, derived.index);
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

/**
 * Whether a dataset run by itself fetches the comparison period: it says `compare: true`, or it is
 * derived and a dataset it reads compares. A derived dataset that compares has every dataset it
 * reads fetch the comparison too, so its SQL never joins one period with another.
 */
export function compares(datasets: Datasets, name: string): boolean {
  for (const [, dataset] of walkDatasets(datasets, name)) {
    if (dataset.compare === true) {
      return true;
    }
  }
  return false;
}

/** Whether a dataset's dates come from a date input: its own dateRange, or one it reads through. */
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

/** Why a derived dataset can't run, as sentences for the app's author. */
export function derivedProblems(name: string, datasets: Datasets, inputs: Inputs): string[] {
  const derived = derivedAt(datasets, name);
  if (derived === undefined) {
    return [];
  }
  const reads = sqlReads(derived.sql);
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
  if (below.length === 0 && !earlier.some((n) => reads.names.has(n.toLowerCase()))) {
    problems.push(
      `Dataset ${name} is derived, so its SQL needs to read a dataset declared above it, by its name.`,
    );
  }
  problems.push(...sourceProblems(name, derived.sources, reads.names, earlier));
  const refs = new Map(reads.inputs.map((ref) => [writeRef(ref), ref]));
  for (const [text, ref] of refs) {
    const input = inputOf(inputs, ref.name);
    const problem =
      input?.type === "select" && input.multiple === true
        ? "takes several values and can only be used in a Cube dataset filter"
        : inputRefProblem(ref, inputs);
    if (problem !== undefined) {
      problems.push(`Dataset ${name}'s SQL reads ${text}, which ${problem}.`);
    }
  }
  return problems;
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

/** The words that end a FROM clause's list of tables. */
const LIST_ENDS = new Set(
  "select where group having window qualify order limit offset union intersect except".split(" "),
);

/** Functions whose arguments take FROM as a word of their own, as in extract(year from day). */
const FROM_FUNCTIONS = new Set(["extract", "overlay", "substring", "trim"]);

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

/** The SQL between one pair of brackets, or outside them all. */
interface SqlScope {
  /** Whether the scan is in a FROM clause, where a comma starts another table. */
  inTables: boolean;
  readonly fromFunction: boolean;
}

interface SqlRewriteState {
  expectTable: boolean;
  /** The last word or character, in lowercase, with the quotes of a quoted name. */
  prevToken: string;
  scope: SqlScope;
  readonly outer: SqlScope[];
}

/** Follows a word that names no table: FROM and JOIN come before one, and others end the list. */
function readWord(state: SqlRewriteState, word: string): void {
  const { scope, prevToken } = state;
  const isFrom = word === "from" && !scope.fromFunction && prevToken !== "distinct";
  state.expectTable = isFrom || word === "join";
  if (isFrom) {
    scope.inTables = true;
  } else if (LIST_ENDS.has(word) && prevToken !== ".") {
    scope.inTables = false;
  }
}

function readCharacter(state: SqlRewriteState, raw: string): void {
  if ("([{".includes(raw)) {
    state.outer.push(state.scope);
    state.scope = { inTables: false, fromFunction: FROM_FUNCTIONS.has(state.prevToken) };
  } else if (")]}".includes(raw)) {
    state.scope = state.outer.pop() ?? state.scope;
  }
  state.expectTable = raw === "," && state.scope.inTables;
}

function rewriteSqlPiece(
  sql: string,
  at: number,
  state: SqlRewriteState,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): { readonly text: string; readonly end: number } {
  const piece = pieceAt(sql, at);
  const raw = sql.slice(at, piece.end);
  if (piece.parameter !== undefined) {
    const next = inputRenames.get(piece.parameter.toLowerCase());
    state.expectTable = false;
    state.prevToken = "$";
    return { text: next === undefined ? raw : `$${next}`, end: piece.end };
  }
  if (piece.name !== undefined) {
    const lower = piece.name.toLowerCase();
    const shouldRename: boolean =
      state.expectTable || (sql[piece.end] === "." && state.prevToken !== ".");
    if (shouldRename) {
      state.expectTable = false;
    } else {
      readWord(state, raw.toLowerCase());
    }
    state.prevToken = raw.toLowerCase();
    return {
      text: shouldRename ? renameTableToken(raw, lower, datasetRenames) : raw,
      end: piece.end,
    };
  }
  if (!isCommentOrSpace(raw)) {
    readCharacter(state, raw);
    state.prevToken = raw;
  }
  return { text: raw, end: piece.end };
}

/**
 * Rewrites `$input` parameters and the dataset references in derived SQL, which follow `FROM`,
 * `JOIN`, or a comma in a list of tables, or qualify a column as in `table.col`. Leaves string
 * literals, comments, and aliases untouched.
 */
export function rewriteDerivedSql(
  sql: string,
  inputRenames: ReadonlyMap<string, string>,
  datasetRenames: ReadonlyMap<string, string>,
): string {
  if (inputRenames.size === 0 && datasetRenames.size === 0) {
    return sql;
  }
  const out: string[] = [];
  const state: SqlRewriteState = {
    expectTable: false,
    prevToken: "",
    scope: { inTables: false, fromFunction: false },
    outer: [],
  };
  let at = 0;
  while (at < sql.length) {
    const step = rewriteSqlPiece(sql, at, state, inputRenames, datasetRenames);
    out.push(step.text);
    at = step.end;
  }
  return out.join("");
}
