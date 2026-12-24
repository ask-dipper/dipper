import {
  ANSWER,
  AnswerChart,
  CHART_CELL_LIMIT,
  CHART_SERIES_LIMIT,
  ChartRequest,
  type ChartResult,
} from "../apps/answer.ts";
import type { SeriesComponent } from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { ROW_LIMIT, type Column, type QueryResult } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { maskContacts, seesContacts } from "../privacy/mask.ts";

type Chart = ChartRequest["chart"];
type Cohorts = NonNullable<ChartRequest["cohorts"]>;

export const answerChart = defineCommand({
  name: "answer.chart",
  description:
    "Shows an existing computed result as a line or bar chart in chat, without running a query or changing an app. Refer to a result from this conversation, or supply the table of already calculated values. Keep its metrics, scope, and level of detail. The line names the actual dates, filters, and groups when known.",
  input: ChartRequest,
  output: AnswerChart,
  effects: "read",
  mcp: false,
  role: "viewer",
  chatOnly: true,
  run: async (input, context) => {
    const { table, asOf, dates, note } = await getTable(input.source, context);
    const { chart, line, cohorts } = input;
    const fields = chartFields(table.columns, chart);
    const canSeeContacts = seesContacts(context.person.scopes);
    const layout = seriesLayout(table, fields, canSeeContacts);
    const component = chartComponent(chart, layout, fields.y, cohorts);
    return {
      result: {
        line,
        analysis: { grouping: [chart.x, ...(chart.by === undefined ? [] : [chart.by])] },
        app: { id: ANSWER, title: line, layout: { fill: component } },
        result: {
          columns: table.columns,
          current: { rows: table.rows, dates: dates ?? null, truncated: table.truncated },
          comparison: null,
          note: note ?? null,
        },
      },
      ...(asOf === undefined ? {} : { asOf }),
    };
  },
});

async function getTable(source: ChartRequest["source"], context: Context): Promise<ChartResult> {
  const result = "ref" in source ? await context.chartResult?.(source.ref) : source;
  if (result === undefined) {
    throw new CommandError("not_found", "That result has no saved table in this conversation.");
  }
  if (result.table.rows.length === 0 || result.table.rows.length > ROW_LIMIT) {
    throw new CommandError(
      "invalid_input",
      `A chart needs between 1 and ${String(ROW_LIMIT)} saved rows.`,
    );
  }
  return result;
}

function chartFields(columns: readonly Column[], chart: Chart) {
  const byName = new Map(columns.map((column) => [column.name, column]));
  if (byName.size !== columns.length) {
    throw new CommandError(
      "invalid_input",
      "The result has more than one column with the same name.",
    );
  }
  const x = byName.get(chart.x);
  if (x === undefined || (x.type !== "time" && x.type !== "string")) {
    throw new CommandError(
      "invalid_input",
      "Use a date or category column for the chart's x axis.",
    );
  }
  const by = chart.by === undefined ? undefined : byName.get(chart.by);
  if (chart.by !== undefined && (by?.type !== "string" || by === x)) {
    throw new CommandError(
      "invalid_input",
      "Use a different category column for the series split.",
    );
  }
  return { x, by, y: chart.y.map((name) => numericColumn(byName.get(name))) };
}

function numericColumn(column: Column | undefined): Column {
  if (column?.type !== "number") {
    throw new CommandError(
      "invalid_input",
      "Every y field must name a number column in the result.",
    );
  }
  return column;
}

type Fields = ReturnType<typeof chartFields>;

function category(value: unknown, column: Column, canSeeContacts: boolean): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new CommandError("invalid_input", `Every row needs a value for ${column.title}.`);
  }
  if (column.type !== "time") {
    if (!canSeeContacts && maskContacts(value) !== value) {
      throw new CommandError(
        "invalid_input",
        "The chart can't use hidden contact details for its categories.",
      );
    }
    return value;
  }
  const time = Date.parse(value);
  if (!/^\d{4}-\d{2}-\d{2}($|[T ])/.test(value) || !Number.isFinite(time)) {
    throw new CommandError("invalid_input", `${column.title} contains a value that is not a date.`);
  }
  return String(time);
}

function seriesLayout(
  { rows }: QueryResult,
  { x, by, y }: Fields,
  canSeeContacts: boolean,
): Set<string> {
  const xValues = new Map<string, Set<string>>();
  const series = new Set<string>();
  for (const row of rows) {
    const bucket = category(row[x.name], x, canSeeContacts);
    const split = by === undefined ? "" : category(row[by.name], by, canSeeContacts);
    const present = xValues.get(bucket) ?? new Set<string>();
    if (present.has(split)) {
      throw new CommandError(
        "invalid_input",
        "Multiple rows share the same chart position and series. A chart would hide values.",
      );
    }
    present.add(split);
    xValues.set(bucket, present);
    series.add(split);
    checkValues(row, y);
  }
  const count = series.size * y.length;
  if (count > CHART_SERIES_LIMIT || xValues.size * count > CHART_CELL_LIMIT) {
    throw new CommandError(
      "invalid_input",
      "This result has too many series or chart positions. Keep it as a table.",
    );
  }
  return series;
}

function checkValues(row: QueryResult["rows"][number], columns: readonly Column[]): void {
  for (const { name, title } of columns) {
    const value = row[name];
    if (value !== null && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new CommandError(
        "invalid_input",
        `${title} must contain numbers or nulls in every row.`,
      );
    }
  }
}

function chartComponent(
  { by, ...chart }: Chart,
  series: ReadonlySet<string>,
  measures: readonly Column[],
  cohorts: Cohorts | undefined,
): SeriesComponent {
  const component = { ...chart, id: ANSWER, dataset: ANSWER, events: false };
  if (cohorts === undefined) {
    return component;
  }
  const { selected, population } = cohorts;
  checkCohorts(by === undefined ? measures : undefined, series, cohorts);
  return {
    ...component,
    colors: { [selected]: 1, [population]: 2 },
    ...(chart.type === "line" ? { strokes: { [population]: "dashed" } } : {}),
  };
}

function checkCohorts(
  measures: readonly Column[] | undefined,
  split: ReadonlySet<string>,
  { selected, population }: Cohorts,
): void {
  const labels =
    measures === undefined
      ? new Map([...split].map((value) => [value, value]))
      : new Map(measures.map(({ name, shortTitle, title }) => [name, shortTitle ?? title]));
  if (
    !labels.has(selected) ||
    !labels.has(population) ||
    labels.get(selected) === labels.get(population)
  ) {
    throw new CommandError(
      "invalid_input",
      "The chart needs separately named series for the selected group and the broader population.",
    );
  }
}
