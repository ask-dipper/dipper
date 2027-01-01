// Runs a derived dataset (concept/datasets.md#derived-datasets): its SQL, in the locked-down DuckDB,
// or its Python function (function-over.ts), over the rows of the datasets declared above it, with
// the person's input values. The upstreams are read as the person first, so it sees only rows the
// person may see.
import { ROW_LIMIT, SQL_ROW_LIMIT, type QueryResult } from "../cube/schema.ts";
import type { RunSql } from "../derived/sql-turns.ts";
import { CommandError } from "../errors.ts";
import { needsMainThread } from "../main-thread.ts";
import {
  prepareSql,
  sqlParameters,
  upstreamTables,
  type DatasetResult,
  holdsValues,
  isDerived,
  type App,
  type SqlDataset,
  type Ungoverned,
} from "@dipper/contracts";
import type { ResolvedValue } from "./query.ts";

type Values = Readonly<Record<string, ResolvedValue>>;

/** A dataset's result, with what a derived dataset over it needs to know about its comparison. */
export interface Ran {
  readonly result: DatasetResult;
  /**
   * When there is a comparison period, the date inputs it replaced, each holding the comparison's
   * dates. Every other input keeps its current value in the comparison.
   */
  readonly compared?: Values | undefined;
  /** What a function that reads these rows has to say of them, such as periods left out. */
  readonly warnings?: readonly string[];
}

/** One upstream's rows for a period, under the name the calculation reads them by. */
interface PeriodTable {
  readonly name: string;
  readonly result: QueryResult;
}

/** What a calculation returns for one period. */
interface Worked extends QueryResult {
  /** How, in a sentence. Without one, those of the datasets it reads stand. */
  readonly how?: string | undefined;
  readonly warnings?: readonly string[];
}

/** Works out one period's rows from its tables, with the period's input values. */
export type Calculate = (tables: readonly PeriodTable[], values: Values) => Promise<Worked>;

/** The calculation of a dataset whose SQL runs in turn with the request's other runs. */
export function sqlOver(
  { sql, how }: SqlDataset,
  inputs: App["inputs"],
  runSql: RunSql,
): Calculate {
  const prepared = prepareSql(sql, inputs ?? {});
  return async (tables, values) => ({
    ...(await runSql({
      sql: prepared.sql,
      tables,
      parameters: sqlParameters(prepared, inputs ?? {}, values),
    })),
    how,
  });
}

export interface DerivedRun {
  readonly app: App;
  /** The derived dataset's name in the app. */
  readonly name: string;
  /** The person's input values for the current period. */
  readonly values: Values;
  /** Runs a dataset declared above, as the person. */
  readonly upstream: (name: string) => Promise<Ran>;
  readonly calculate: Calculate;
  /** Whether a function works the rows out. SQL over a function's rows isn't governed either. */
  readonly ungoverned?: boolean;
}

interface Upstream extends Ran {
  readonly name: string;
  /** The most rows the SQL reads from it: fewer from a derived dataset, which holds fewer. */
  readonly limit: number;
}

type Period = "current" | "comparison";

/**
 * Runs the calculation over the upstreams' current rows and, when an upstream has a comparison period,
 * again over their comparison rows. The runner has every upstream of a derived dataset that
 * compares fetch the comparison, so only an upstream that reads no compared date input has none,
 * and gives its current rows to both runs. Refuses an
 * upstream that is missing rows, since working from part of the data gives a wrong answer.
 */
export async function runDerived(run: DerivedRun): Promise<Ran> {
  needsMainThread("a calculation over rows");
  const { name, values, calculate } = run;
  const upstreams = await loadUpstreams(run);
  const compared = upstreams.some((upstream) => upstream.result.comparison !== null)
    ? replacedDates(upstreams)
    : undefined;
  // Both periods' tables are checked before either runs.
  const current = upstreams.map((upstream) => tableOf(name, upstream, "current"));
  const earlier = compared && upstreams.map((upstream) => tableOf(name, upstream, "comparison"));
  const [main, prior] = await Promise.all([
    calculate(current, values),
    earlier && calculate(earlier, { ...values, ...compared }),
  ]);
  const said = [...upstreams, main, ...(prior === undefined ? [] : [prior])];
  const warnings = [...new Set(said.flatMap((each) => each.warnings ?? []))];
  const ungoverned = isUngovernedRun(run, upstreams);
  const period = periodOf(upstreams);
  return {
    result: {
      columns: main.columns,
      current: { dates: period.dates, rows: main.rows, truncated: main.truncated },
      comparison:
        prior === undefined || period.comparison === null
          ? null
          : { ...period.comparison, rows: prior.rows, truncated: prior.truncated },
      note: period.note,
      ...(ungoverned ? { ungoverned: { ...howOf(main, upstreams), warnings } } : {}),
    },
    compared,
    warnings,
  };
}

/** Whether a function, or values written into the SQL, gave any of the rows. */
const isUngovernedRun = (run: DerivedRun, upstreams: readonly Upstream[]): boolean =>
  run.ungoverned === true ||
  holdsValues(run.app.datasets ?? {}, run.name) ||
  upstreams.some(({ result }) => result.ungoverned !== undefined);

/** The calculation's own sentence, or else those of the datasets it reads. */
function howOf({ how }: Worked, upstreams: readonly Upstream[]): Pick<Ungoverned, "how"> {
  const said =
    how === undefined ? upstreams.flatMap(({ result }) => result.ungoverned?.how ?? []) : [how];
  return said.length === 0 ? {} : { how: [...new Set(said)] };
}

async function loadUpstreams({ app, name, upstream }: DerivedRun): Promise<Upstream[]> {
  const datasets = app.datasets ?? {};
  const names = upstreamTables(datasets, name);
  // A deck keeps an imported chart's numbers in its SQL, which then reads no dataset.
  if (names.length === 0 && app.slides === undefined) {
    throw new CommandError(
      "invalid_input",
      `Dataset ${name} is derived, so it needs to read a dataset declared above it.`,
    );
  }
  return Promise.all(
    names.map(async ({ alias, source: each }) => {
      const dataset = datasets[each];
      const derived = dataset !== undefined && isDerived(dataset);
      return { name: alias, limit: derived ? ROW_LIMIT : SQL_ROW_LIMIT, ...(await upstream(each)) };
    }),
  );
}

/** One upstream's rows for a period, as a table under the dataset's name. */
function tableOf(derived: string, upstream: Upstream, period: Period): PeriodTable {
  const { columns, current, comparison } = upstream.result;
  const { rows, truncated } = period === "comparison" && comparison !== null ? comparison : current;
  if (truncated) {
    const limit = upstream.limit.toLocaleString("en-US");
    throw new CommandError(
      "invalid_input",
      `Dataset ${upstream.name} has more than ${limit} rows, so ${derived} would be worked out from only some of them. Narrow ${upstream.name} with a filter, or group it more coarsely.`,
    );
  }
  return { name: upstream.name, result: { columns, rows, truncated: false } };
}

/**
 * The date inputs the upstreams' comparisons replaced, each with the comparison's dates. Two
 * upstreams that compare one input compare it the same way, so they agree on its dates.
 */
function replacedDates(upstreams: readonly Upstream[]): Values {
  return Object.fromEntries(
    upstreams.flatMap((upstream) => Object.entries(upstream.compared ?? {})),
  );
}

/**
 * The periods the derived rows cover, which the SQL can't say: those of the first upstream that
 * reads a date input, and of the first that has a comparison. The note is the first upstream's
 * reason for having no comparison.
 */
function periodOf(upstreams: readonly Upstream[]): Pick<DatasetResult, "note"> & {
  readonly dates: DatasetResult["current"]["dates"];
  readonly comparison: Pick<NonNullable<DatasetResult["comparison"]>, "compare" | "dates"> | null;
} {
  const results = upstreams.map((upstream) => upstream.result);
  const dated = results.find((result) => result.current.dates !== null);
  const compared = results.find((result) => result.comparison !== null)?.comparison;
  return {
    dates: dated?.current.dates ?? null,
    comparison:
      compared === undefined || compared === null
        ? null
        : { compare: compared.compare, dates: compared.dates },
    note: results.find((result) => result.note !== null)?.note ?? null,
  };
}
