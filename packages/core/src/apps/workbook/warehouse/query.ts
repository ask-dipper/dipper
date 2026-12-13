import {
  type WarehouseSource,
  type DatasetFilter,
  type CubeDataset,
  dateRangeProblems,
  parseRef,
  resolveDates,
  todayIn,
  SHEET_COLUMNS,
  MAX_WORKBOOK_CELLS,
  type QueryResult,
} from "@dipper/contracts";
import type { Context } from "../../../command.ts";
import {
  checkMembers,
  load,
  membersOf,
  type Facts,
  type LoadRequest,
} from "../../../cube/client.ts";
import { withFixedOrder } from "../../../cube/fixed-order.ts";
import { CommandError, invalidInput } from "../../../errors.ts";
import { loadRequest } from "../../run.ts";
import { renameWeekColumn } from "../../weeks.ts";

function dynamic(filter: DatasetFilter): boolean {
  if ("and" in filter) {
    return filter.and.some(dynamic);
  }
  if ("or" in filter) {
    return filter.or.some(dynamic);
  }
  return filter.values?.some((value) => parseRef(value) !== undefined) === true;
}

function checkFields(dataset: CubeDataset) {
  const { measures = [], dimensions = [] } = dataset;
  if (!measures.length) {
    throw invalidInput("Choose at least one metric.");
  }
  const selected = [...dimensions, ...measures];
  if (new Set(selected).size !== selected.length) {
    throw invalidInput("Choose each metric and dimension just once.");
  }
  if (selected.length > SHEET_COLUMNS) {
    throw invalidInput("Choose fewer metrics or dimensions to fit 52 columns.");
  }
  if (dataset.timeDimension?.dateRange !== undefined || dataset.filters?.some(dynamic) === true) {
    throw invalidInput(
      "Use literal filters and set dates on the source. Spreadsheet tabs have no dashboard inputs.",
    );
  }
}

function checkSource({ dataset, layout, dates }: WarehouseSource) {
  checkFields(dataset);
  const { timeDimension } = dataset;
  if (layout === "monthly" && timeDimension?.granularity !== "month") {
    throw invalidInput(
      "A monthly pivot needs a time dimension grouped by month. Use a flat table for undated data.",
    );
  }
  if (dates && !timeDimension) {
    throw invalidInput("Choose a date dimension for this range, or leave dates out.");
  }
  if (dataset.compare === true || dates?.compare !== undefined) {
    throw invalidInput("Leave out comparisons. Calculate differences on an editable tab.");
  }
}

function requestFor(context: Context, source: WarehouseSource): LoadRequest {
  checkSource(source);
  const { dataset, dates } = source;
  const { timeDimension } = dataset;
  if (!dates || !timeDimension) {
    return loadRequest(context, dataset, {});
  }
  const problems = dateRangeProblems(dates, context.weekStart);
  if (problems.length) {
    throw invalidInput(problems.join(" "));
  }
  const datesNow = resolveDates(dates, todayIn(context.timezone, context.now()), context.weekStart);
  const period = { ...timeDimension, dateRange: "$dates" };
  return loadRequest(context, { ...dataset, timeDimension: period }, { dates: datesNow });
}

function verifyKind(facts: Facts, dataset: CubeDataset) {
  const { measures = [], dimensions = [], timeDimension, segments = [] } = dataset;
  const cubes = facts.meta.cubes;
  const metrics = new Set(cubes.flatMap((cube) => cube.measures.map((m) => m.name)));
  const groups = new Map(
    cubes.flatMap((cube) => cube.dimensions.map((d) => [d.name, d.type] as const)),
  );
  const saved = new Set(cubes.flatMap((cube) => cube.segments?.map((s) => s.name) ?? []));
  if (measures.some((m) => !metrics.has(m))) {
    throw invalidInput("Choose a metric from metric.list, using its full name.");
  }
  if (dimensions.some((d) => !groups.has(d))) {
    throw invalidInput("Break down the result by dimensions from the selected cube or view.");
  }
  if (timeDimension && groups.get(timeDimension.dimension) !== "time") {
    throw invalidInput("Choose a time dimension from this cube or view.");
  }
  if (segments.some((s) => !saved.has(s))) {
    throw invalidInput("Choose a saved segment from this cube or view.");
  }
}

interface Access {
  readonly request: LoadRequest;
  readonly facts: Facts;
}

async function allowed(
  context: Context,
  source: WarehouseSource,
  request: LoadRequest,
): Promise<Access> {
  const names = membersOf(request.query);
  if (source.dataset.timeDimension) {
    names.push(source.dataset.timeDimension.dimension);
  }
  if (new Set(names.map((n) => n.split(".")[0])).size !== 1) {
    throw invalidInput(
      "Choose metrics, dimensions, dates and filters from one cube or published view. Use separate tabs for incompatible metrics.",
    );
  }
  const facts = await checkMembers(context.cube, request);
  if (names.some((n) => facts.personal.has(n))) {
    throw new CommandError(
      "restricted",
      "This warehouse tab needs personal data access. Its cells and dependent results are unavailable.",
    );
  }
  verifyKind(facts, source.dataset);
  return { request, facts };
}

export async function authorize(context: Context, source: WarehouseSource): Promise<Access> {
  return allowed(context, source, requestFor(context, source));
}

/** A copy is readable as an ordinary cell by anyone this workbook might later be shared with. */
export async function workspaceAccess(
  context: Context,
  source: WarehouseSource,
  request: LoadRequest,
): Promise<Access | undefined> {
  try {
    return await allowed(context, source, { ...request, groups: ["everyone"] });
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}

export async function rowsFor(context: Context, { request, facts }: Access): Promise<QueryResult> {
  const limit = Math.min(request.query.limit ?? MAX_WORKBOOK_CELLS, MAX_WORKBOOK_CELLS);
  // The preview signs rows in display order. Resolve ties before Cube applies the limit.
  const fixed = { ...request, query: withFixedOrder(request.query) };
  const result = await load(context.cube, fixed, facts, { limit: limit + 1 });
  const truncated = result.rows.length > limit;
  const rows = { ...result, rows: result.rows.slice(0, limit), truncated };
  const time = request.query.timeDimensions?.[0];
  return time ? renameWeekColumn(rows, time.dimension, context.weekStart) : rows;
}
