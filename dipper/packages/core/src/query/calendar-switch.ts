// Rewrites an incompatible multi-fact query's primary cube date to calendar.day when every
// queried fact cube joins calendar and the requested granularity is day or coarser.
import type { Context } from "../command.ts";
import { CALENDAR } from "../cube/built-in.ts";
import {
  canSplitAll,
  collectFilterMembers,
  requiredFactsFor,
  splitMember,
  type QueryFilter,
} from "../cube/join-error.ts";
import { memberOf } from "../cube/personal.ts";
import { visibleMeta } from "../cube/request.ts";
import { Filter, type DateRange, type QueryInput } from "../cube/schema.ts";
import { readModelReach } from "../model/view-reach.ts";
import type { JoinReach } from "../cube/view-reach.ts";
import { Value } from "typebox/value";

const CALENDAR_DAY = `${CALENDAR}.day`;
const ALLOWED_GRANULARITIES = new Set(["day", "week", "month", "quarter", "year"]);

function orderBaseAndSuffix(member: string): readonly [string, string] {
  const base = memberOf(member);
  return [base, member.slice(base.length)];
}

/** The fields the query groups, filters, or sorts by. */
function candidateFields(input: QueryInput): string[] {
  return [
    ...new Set([
      ...(input.timeDimensions ?? []).map((time) => time.dimension),
      ...(input.dimensions ?? []),
      ...(input.filters ?? []).flatMap(collectFilterMembers),
      ...(input.order ?? []).map(([member]) => memberOf(member)),
    ]),
  ];
}

function factsOf(measures: readonly string[], reach: JoinReach): Set<string> {
  return new Set(measures.flatMap((measure) => [...(requiredFactsFor(measure, reach) ?? [])]));
}

function timeDimensionsAllowed(input: QueryInput, field: string): boolean {
  return (input.timeDimensions ?? []).every(
    (time) =>
      time.dimension !== field ||
      time.granularity === undefined ||
      ALLOWED_GRANULARITIES.has(time.granularity),
  );
}

function orderAllowed(input: QueryInput, field: string): boolean {
  return (input.order ?? []).every(([raw]) => {
    const [base, suffix] = orderBaseAndSuffix(raw);
    return base !== field || suffix === "" || ALLOWED_GRANULARITIES.has(suffix.slice(1));
  });
}

/**
 * A date with a time of day, or a phrase such as "last 36 hours". Cube reads any other phrase as
 * whole days, even "from 7 days ago to now".
 */
const WITHIN_DAY = /\d{4}-\d{2}-\d{2}[T ]\d|\b(?:second|minute|hour)/iu;
const DAY_START = /[T ]00:00(?::00(?:\.0+)?)?$/u;
const DAY_END = /[T ]23:59:59(?:\.9+)?$/u;

/** Whether dates start and end with whole days. calendar.day has no row for part of one. */
function inWholeDays(dates: DateRange | readonly string[]): boolean {
  if (typeof dates === "string") {
    return !WITHIN_DAY.test(dates);
  }
  const [start = "", end = "", ...more] = dates;
  return (
    (more.length === 0 && DAY_START.test(start) && DAY_END.test(end)) ||
    dates.every((date) => !WITHIN_DAY.test(date))
  );
}

/** Operators that split the rows just before the time they name, so a day's start splits none. */
const SPLITS_BEFORE = new Set(["beforeDate", "afterOrOnDate"]);

function filterInWholeDays(filter: Filter, field: string): boolean {
  if ("member" in filter) {
    const { member, operator, values = [] } = filter;
    return (
      member !== field ||
      inWholeDays(values) ||
      (SPLITS_BEFORE.has(operator) && values.every((value) => DAY_START.test(value)))
    );
  }
  const children = "or" in filter ? filter.or : filter.and;
  return children.every((child) => filterInWholeDays(child, field));
}

function datesAllowed(input: QueryInput, field: string): boolean {
  const ranges = (input.timeDimensions ?? [])
    .filter(({ dimension }) => dimension === field)
    .flatMap(({ dateRange, compareDateRange = [] }) => [
      ...(dateRange === undefined ? [] : [dateRange]),
      ...compareDateRange,
    ]);
  return (
    ranges.every(inWholeDays) &&
    (input.filters ?? []).every((filter) => filterInWholeDays(filter, field))
  );
}

/** Whether calendar.day, which has one row for each day, can stand in for the date. */
function readsWholeDays(input: QueryInput, field: string): boolean {
  return (
    timeDimensionsAllowed(input, field) && orderAllowed(input, field) && datesAllowed(input, field)
  );
}

function rewriteMember(member: string, replace: ReadonlySet<string>): string {
  const [base, suffix] = orderBaseAndSuffix(member);
  return replace.has(base) ? `${CALENDAR_DAY}${suffix}` : member;
}

function rewriteFilter(filter: QueryFilter, replace: ReadonlySet<string>): unknown {
  if ("or" in filter) {
    return { or: filter.or.map((child) => rewriteFilter(child, replace)) };
  }
  return "and" in filter
    ? { and: filter.and.map((child) => rewriteFilter(child, replace)) }
    : { ...filter, member: rewriteMember(filter.member, replace) };
}

/**
 * The entries with one kept of those that now name the same calendar field. Undefined when two of
 * them disagree.
 */
function merged<T>(entries: readonly T[], nameOf: (entry: T) => string): T[] | undefined {
  const calendar = new Map<string, T>();
  const kept: T[] = [];
  for (const entry of entries) {
    const name = nameOf(entry);
    const same = calendar.get(name);
    if (same !== undefined) {
      if (!Value.Equal(same, entry)) {
        return undefined;
      }
      continue;
    }
    if (memberOf(name) === CALENDAR_DAY) {
      calendar.set(name, entry);
    }
    kept.push(entry);
  }
  return kept;
}

function rewriteTimeDimensions(
  timeDimensions: QueryInput["timeDimensions"] = [],
  replace: ReadonlySet<string>,
): QueryInput["timeDimensions"] {
  const rewritten = timeDimensions.map((time) =>
    replace.has(time.dimension) ? { ...time, dimension: CALENDAR_DAY } : time,
  );
  return replace.size > 1 ? merged(rewritten, (time) => time.dimension) : rewritten;
}

function rewriteOrder(
  order: QueryInput["order"] = [],
  replace: ReadonlySet<string>,
): QueryInput["order"] {
  const rewritten = order.map(([member, dir]): [string, "asc" | "desc"] => [
    rewriteMember(member, replace),
    dir,
  ]);
  return replace.size > 1 ? merged(rewritten, ([member]) => member) : rewritten;
}

/** Whether two dates became one that the query now both lists and splits by. */
function collides(
  replace: ReadonlySet<string>,
  dimensions: readonly string[],
  timeDimensions: NonNullable<QueryInput["timeDimensions"]>,
): boolean {
  return (
    replace.size > 1 &&
    dimensions.includes(CALENDAR_DAY) &&
    timeDimensions.some((time) => time.dimension === CALENDAR_DAY)
  );
}

/** The query with calendar.day in place of these dates. Undefined when they can't be one field. */
function applyRewrite(input: QueryInput, replace: ReadonlySet<string>): QueryInput | undefined {
  const timeDimensions = rewriteTimeDimensions(input.timeDimensions, replace);
  const order = rewriteOrder(input.order, replace);
  const dimensions = [
    ...new Set((input.dimensions ?? []).map((dimension) => rewriteMember(dimension, replace))),
  ];
  if (
    timeDimensions === undefined ||
    order === undefined ||
    collides(replace, dimensions, timeDimensions)
  ) {
    return undefined;
  }
  const filters = input.filters?.map((each) => Value.Parse(Filter, rewriteFilter(each, replace)));
  return {
    ...input,
    ...(input.timeDimensions === undefined ? {} : { timeDimensions }),
    ...(input.dimensions === undefined ? {} : { dimensions }),
    ...(filters === undefined ? {} : { filters }),
    ...(input.order === undefined ? {} : { order }),
  };
}

function shouldSkipSwitch(input: QueryInput, fields: readonly string[]): boolean {
  const measures = input.measures ?? [];
  if (input.sql !== undefined || measures.length === 0) {
    return true;
  }
  if (fields.length === 0 || fields.includes(CALENDAR_DAY)) {
    return true;
  }
  return new Set([...measures, ...fields].map((member) => splitMember(member)[0])).size < 2;
}

/**
 * When a multi-fact query groups or filters by a cube's declared primary date that another
 * queried measure cannot join, switches that date to `calendar.day` if every fact joins
 * `calendar`, `calendar.day` is visible, and the query reads whole days only.
 */
export async function withCalendarSwitch(input: QueryInput, context: Context): Promise<QueryInput> {
  const fields = candidateFields(input);
  if (shouldSkipSwitch(input, fields)) {
    return input;
  }
  const measures = input.measures ?? [];
  const reach = await readModelReach(context.repoDir, context.modelEdits);
  const unreachable = fields.filter((field) => !canSplitAll(field, measures, reach));
  if (unreachable.length === 0) {
    return input;
  }
  if (!reach.sharedDimensionCubes(factsOf(measures, reach)).includes(CALENDAR)) {
    return input;
  }
  const { cubes } = await visibleMeta(context);
  const calendar = cubes.find((cube) => cube.name === CALENDAR);
  if (calendar?.dimensions.some((each) => each.name === CALENDAR_DAY) !== true) {
    return input;
  }
  const primary = new Set(
    cubes.flatMap(({ name, meta }) => (meta?.date === undefined ? [] : [`${name}.${meta.date}`])),
  );
  const replace = new Set(
    unreachable.filter((field) => primary.has(field) && readsWholeDays(input, field)),
  );
  return replace.size === 0 ? input : (applyRewrite(input, replace) ?? input);
}
