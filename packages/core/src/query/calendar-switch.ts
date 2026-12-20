// Rewrites an incompatible multi-fact query's primary cube date to calendar.day when every
// queried fact cube joins calendar and the requested granularity is day or coarser.
import type { Context } from "../command.ts";
import { CALENDAR } from "../cubes/calendar-file.ts";
import {
  checkFactReach,
  collectFilterMembers,
  requiredFactsFor,
  splitMember,
} from "../cube/join-error.ts";
import { memberOf } from "../cube/personal.ts";
import { visibleMeta } from "../cube/request.ts";
import type { Filter, QueryInput } from "../cube/schema.ts";
import { readModelReach } from "../model/view-reach.ts";
import type { JoinReach } from "../cube/view-reach.ts";
import { Value } from "typebox/value";
import { Filter as FilterSchema } from "../cube/schema.ts";

const CALENDAR_DAY = `${CALENDAR}.day`;
const ALLOWED_GRANULARITIES = new Set(["day", "week", "month", "quarter", "year"]);

type QueryFilter = QueryInput["filters"] extends readonly (infer F)[] | undefined ? F : never;

function cubePrefix(member: string): string {
  return splitMember(member)[0];
}

function orderBaseAndSuffix(member: string): readonly [string, string] {
  const base = memberOf(member);
  return [base, member.slice(base.length)];
}

function candidateFields(input: QueryInput): string[] {
  const fields = new Set<string>();
  for (const time of input.timeDimensions ?? []) {
    fields.add(time.dimension);
  }
  for (const dim of input.dimensions ?? []) {
    fields.add(dim);
  }
  for (const filter of input.filters ?? []) {
    for (const member of collectFilterMembers(filter)) {
      fields.add(member);
    }
  }
  for (const [member] of input.order ?? []) {
    fields.add(memberOf(member));
  }
  return [...fields];
}

function collectMeasureFacts(measures: readonly string[], reach: JoinReach): Set<string> {
  const facts = new Set<string>();
  for (const measure of measures) {
    for (const fact of requiredFactsFor(measure, reach) ?? []) {
      facts.add(fact);
    }
  }
  return facts;
}

function isUnreachableFromMeasures(
  field: string,
  measures: readonly string[],
  reach: JoinReach,
): boolean {
  for (const measure of measures) {
    const [mOwner] = splitMember(measure);
    for (const fact of requiredFactsFor(measure, reach) ?? []) {
      if (!checkFactReach(field, mOwner, fact, reach).reachable) {
        return true;
      }
    }
  }
  return false;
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

function hasAllowedGranularity(input: QueryInput, field: string): boolean {
  return timeDimensionsAllowed(input, field) && orderAllowed(input, field);
}

function rewriteMember(member: string, replace: ReadonlySet<string>): string {
  const [base, suffix] = orderBaseAndSuffix(member);
  return replace.has(base) ? `${CALENDAR_DAY}${suffix}` : member;
}

function rewriteFilterNode(filter: unknown, replace: ReadonlySet<string>): unknown {
  if (typeof filter !== "object" || filter === null) {
    return filter;
  }
  if ("or" in filter && Array.isArray(filter.or)) {
    return { or: filter.or.map((child) => rewriteFilterNode(child, replace)) };
  }
  if ("and" in filter && Array.isArray(filter.and)) {
    return { and: filter.and.map((child) => rewriteFilterNode(child, replace)) };
  }
  if ("member" in filter && typeof filter.member === "string") {
    return { ...filter, member: rewriteMember(filter.member, replace) };
  }
  return filter;
}

function rewriteFilters(
  filters: readonly Filter[] | undefined,
  replace: ReadonlySet<string>,
): Filter[] | undefined {
  if (filters === undefined) {
    return undefined;
  }
  return filters.map((filter: QueryFilter) =>
    Value.Parse(FilterSchema, rewriteFilterNode(filter, replace)),
  );
}

function applyRewrite(input: QueryInput, replace: ReadonlySet<string>): QueryInput {
  const timeDimensions = input.timeDimensions?.map((time) =>
    replace.has(time.dimension) ? { ...time, dimension: CALENDAR_DAY } : time,
  );
  const dimensions = input.dimensions?.map((dim) => rewriteMember(dim, replace));
  const filters = rewriteFilters(input.filters, replace);
  const order = input.order?.map(([member, dir]): [string, "asc" | "desc"] => [
    rewriteMember(member, replace),
    dir,
  ]);
  return {
    ...input,
    ...(timeDimensions === undefined ? {} : { timeDimensions }),
    ...(dimensions === undefined ? {} : { dimensions }),
    ...(filters === undefined ? {} : { filters }),
    ...(order === undefined ? {} : { order }),
  };
}

function calendarDayVisible(
  cubes: readonly {
    readonly name: string;
    readonly dimensions: readonly { readonly name: string }[];
  }[],
): boolean {
  const calendar = cubes.find((cube) => cube.name === CALENDAR);
  return calendar?.dimensions.some((dim) => dim.name === CALENDAR_DAY) ?? false;
}

function primaryDateSet(
  cubes: readonly {
    readonly name: string;
    readonly meta?: { readonly date?: string } | undefined;
  }[],
): Set<string> {
  const dates = new Set<string>();
  for (const cube of cubes) {
    if (typeof cube.meta?.date === "string") {
      dates.add(`${cube.name}.${cube.meta.date}`);
    }
  }
  return dates;
}

function hasIncompatibleField(
  measures: readonly string[],
  fields: readonly string[],
  reach: JoinReach,
): boolean {
  return fields.some((field) => isUnreachableFromMeasures(field, measures, reach));
}

function shouldSkipSwitch(input: QueryInput, fields: readonly string[]): boolean {
  const measures = input.measures ?? [];
  if (input.sql !== undefined || measures.length === 0) {
    return true;
  }
  if (fields.length === 0 || fields.includes(CALENDAR_DAY)) {
    return true;
  }
  return new Set([...measures, ...fields].map(cubePrefix)).size < 2;
}

function collectReplaceable(
  input: QueryInput,
  measures: readonly string[],
  fields: readonly string[],
  reach: JoinReach,
  primaries: ReadonlySet<string>,
): Set<string> {
  return new Set(
    fields.filter(
      (field) =>
        isUnreachableFromMeasures(field, measures, reach) &&
        primaries.has(field) &&
        hasAllowedGranularity(input, field),
    ),
  );
}

/**
 * When a multi-fact query groups or filters by a cube's declared primary date that another
 * queried measure cannot join, switches that date to `calendar.day` if every fact joins
 * `calendar`, `calendar.day` is visible, and only day-or-coarser granularities are requested.
 */
export async function withCalendarSwitch(input: QueryInput, context: Context): Promise<QueryInput> {
  const fields = candidateFields(input);
  if (shouldSkipSwitch(input, fields)) {
    return input;
  }
  const measures = input.measures ?? [];
  const reach = await readModelReach(context.repoDir);
  if (!hasIncompatibleField(measures, fields, reach)) {
    return input;
  }
  if (!reach.sharedDimensionCubes(collectMeasureFacts(measures, reach)).includes(CALENDAR)) {
    return input;
  }
  const meta = await visibleMeta(context);
  if (!calendarDayVisible(meta.cubes)) {
    return input;
  }
  const replace = collectReplaceable(input, measures, fields, reach, primaryDateSet(meta.cubes));
  return replace.size === 0 ? input : applyRewrite(input, replace);
}
