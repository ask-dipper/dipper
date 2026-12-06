// Turns a Cube dataset and resolved input values into a Cube query with concrete dates.
import type { CubeQuery } from "../cube/schema.ts";
import type { Weekday } from "../dates/calendar.ts";
import { periodOf, type Bounded, type Resolved, type Span } from "../dates/resolve.ts";
import { boundsOf } from "./derived.ts";
import { parseRef, type CubeDataset } from "@dipper/contracts";
import { cubeGranularity } from "./weeks.ts";

/** An input's value with its dates worked out. Null means no value. */
export type ResolvedValue = Resolved | string | string[] | number | null;
type Values = Readonly<Record<string, ResolvedValue>>;

import { Filter as CubeFilter } from "@dipper/contracts";
import { mapFilterLeaves } from "./filters.ts";

type Filter = NonNullable<CubeQuery["filters"]>[number];
type MemberFilter = Extract<Filter, { member: string }>;
type TimeDimension = NonNullable<CubeQuery["timeDimensions"]>[number];

export function cubeQuery(
  dataset: CubeDataset,
  values: Values,
  weekStart: Weekday,
  extraFilters: readonly Filter[] = [],
): CubeQuery {
  const { measures, dimensions, segments, order, limit } = dataset;
  const { time, filters: dateFilters } = timeParts(dataset, values, weekStart);
  const filters = [...inputFilters(dataset, values), ...dateFilters, ...extraFilters];
  return {
    ...(measures === undefined ? {} : { measures }),
    ...(dimensions === undefined ? {} : { dimensions }),
    ...(segments === undefined || segments.length === 0 ? {} : { segments }),
    ...(time === undefined ? {} : { timeDimensions: [time] }),
    ...(filters.length === 0 ? {} : { filters }),
    ...(order === undefined ? {} : { order }),
    ...(limit === undefined ? {} : { limit }),
  };
}

/** The dates of the input the dataset's timeDimension reads, or null for none. */
export function datesOf(dataset: CubeDataset, values: Values): Resolved | null {
  const ref = dataset.timeDimension?.dateRange;
  const value = ref === undefined ? null : (values[ref.slice(1)] ?? null);
  return typeof value === "object" && !Array.isArray(value) ? value : null;
}

function timeParts(
  dataset: CubeDataset,
  values: Values,
  weekStart: Weekday,
): { time?: TimeDimension; filters: Filter[] } {
  const { timeDimension } = dataset;
  if (timeDimension === undefined) {
    return { filters: [] };
  }
  const { dimension, granularity } = timeDimension;
  const { dateRange, filters } = dateParts(dimension, datesOf(dataset, values));
  if (granularity === undefined && dateRange === undefined) {
    return { filters };
  }
  const time: TimeDimension = {
    dimension,
    ...(granularity === undefined ? {} : { granularity: cubeGranularity(granularity, weekStart) }),
    ...(dateRange === undefined ? {} : { dateRange }),
  };
  return { time, filters };
}

function isBounded(span: Span): span is Bounded {
  return span.start !== null && span.end !== null;
}

/**
 * One period becomes the time dimension's date range. Open ends, gaps, exclusions, and checks
 * for empty dates become filters, since a date range can't express them.
 */
export function dateParts(
  member: string,
  dates: Resolved | null,
): { dateRange?: [string, string]; filters: Filter[] } {
  if (dates === null) {
    return { filters: [] };
  }
  if (!("spans" in dates)) {
    return { filters: [{ member, operator: dates.match === "null" ? "notSet" : "set" }] };
  }
  // Cube's date ranges take the first and last day.
  const ranges = dates.spans
    .filter(isBounded)
    .map((span): [string, string] => [span.start, periodOf(span).last]);
  const open = dates.spans.filter((span) => !isBounded(span));
  if (dates.match === "not_in") {
    return { filters: ranges.map((values) => ({ member, operator: "notInDateRange", values })) };
  }
  const [only, ...rest] = ranges;
  if (only !== undefined && rest.length === 0 && open.length === 0) {
    return { dateRange: only, filters: [] };
  }
  const within = ranges.map((values): MemberFilter => ({
    member,
    operator: "inDateRange",
    values,
  }));
  return {
    filters: [
      ...(within.length > 1 ? [{ or: within }] : within),
      ...open.map((span) => openFilter(member, span)),
    ],
  };
}

function openFilter(member: string, span: Span): Filter {
  return span.start === null
    ? { member, operator: "beforeDate", values: [span.end] }
    : { member, operator: "afterOrOnDate", values: [span.start] };
}

/** The dataset's own filters, with inputs filled in. A filter that reads an empty input drops. */
function inputFilters(dataset: CubeDataset, values: Values): Filter[] {
  return mapFilterLeaves(dataset.filters ?? [], CubeFilter, (filter): MemberFilter | undefined => {
    if (filter.values === undefined) {
      return { member: filter.member, operator: filter.operator };
    }
    const filled = filter.values.map((value) => fill(value, values));
    const strings = filled.filter((value) => value !== null);
    return strings.length < filled.length
      ? undefined
      : { member: filter.member, operator: filter.operator, values: strings.flat() };
  });
}

function fill(value: string | number | boolean, values: Values): string | string[] | null {
  const ref = parseRef(value);
  if (ref === undefined) {
    return String(value);
  }
  const input = values[ref.name] ?? null;
  if (Array.isArray(input)) {
    return input.length === 0 ? null : input;
  }
  if (input === null || typeof input !== "object") {
    return input === null ? null : String(input);
  }
  return ref.bound === undefined ? null : boundsOf(input)[ref.bound];
}
