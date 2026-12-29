// The period and filters come from the query that ran, not from the rows left after filtering.
import { periodLabel, type Column, type Filter, type QueryResult } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { columnLabel, counted } from "../data/format.ts";
import type { QueryContext } from "../host-api.ts";
import { useWording } from "../wording/level.tsx";
import { COMPONENTS } from "../wording/components.ts";

interface QueryDetailsProps {
  readonly result: QueryResult;
  readonly context: QueryContext | undefined;
}

export function QueryDetails({ result, context }: QueryDetailsProps): ReactNode {
  return (
    <div className="text-caption wrap-anywhere text-fg-2">
      {context === undefined ? (
        <p>Period and filters are not available for this result.</p>
      ) : (
        <Scope context={context} columns={result.columns} />
      )}
      {result.truncated ? (
        <p>Some rows were left out. Ask for a shorter period or add a filter.</p>
      ) : null}
    </div>
  );
}

function Scope({ context, columns }: { context: QueryContext; columns: Column[] }): ReactNode {
  const say = useWording(COMPONENTS);
  const nameOf = (member: string) => memberLabel(member, columns);
  const periods = (context.timeDimensions ?? []).flatMap(
    ({ dimension, dateRange, compareDateRange }) => {
      const ranges = compareDateRange ?? (dateRange === undefined ? [] : [dateRange]);
      return ranges.length === 0
        ? []
        : [`${nameOf(dimension)}: ${ranges.map(rangeLabel).join(" vs. ")}`];
    },
  );
  const filters = [
    ...(context.filters ?? []).map((filter) => filterLabel(filter, nameOf)),
    ...(context.segments ?? []).map(nameOf),
  ];
  return (
    <>
      <p>Period: {periods.length === 0 ? "No separate date range" : periods.join("; ")}</p>
      <p>Filters: {filters.length === 0 ? "No additional filters" : filters.join(" and ")}</p>
      <QueryLimit context={context} />
      {context.hasSql === true ? <p>{say("queryCalculates")}</p> : null}
    </>
  );
}

function QueryLimit({ context }: { readonly context: QueryContext }): ReactNode {
  const say = useWording(COMPONENTS);
  const { limit, timeDimensions } = context;
  if (limit === undefined) {
    return null;
  }
  const perPeriod = timeDimensions?.some(({ compareDateRange }) => compareDateRange !== undefined);
  return (
    <p>
      {say("queryLimit")}: {counted(limit, "row")}
      {perPeriod === true ? " per period" : ""}
    </p>
  );
}

function memberLabel(member: string, columns: Column[]): string {
  const column = columns.find(({ name }) => name === member || name.startsWith(`${member}.`));
  if (column !== undefined) {
    return columnLabel(column);
  }
  // Filtered fields aren't always in the result. Keep their cube to distinguish like-named fields.
  const name = member.replace(/[._]+/g, " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function rangeLabel(range: string | [string, string]): string {
  if (typeof range === "string") {
    return range;
  }
  const [first, last] = range;
  // A range may include times. Don't turn those into dates and hide part of the filter.
  return isDay(first) && isDay(last) ? periodLabel({ first, last }) : `${first} to ${last}`;
}

function isDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return false;
  }
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${day}T`);
}

type Operator = Extract<Filter, { member: string }>["operator"];

const OPERATORS: Record<Operator, string> = {
  equals: "is",
  notEquals: "is not",
  contains: "contains",
  notContains: "does not contain",
  startsWith: "starts with",
  notStartsWith: "does not start with",
  endsWith: "ends with",
  notEndsWith: "does not end with",
  gt: "is more than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  set: "is present",
  notSet: "is missing",
  inDateRange: "is in",
  notInDateRange: "is outside",
  beforeDate: "is before",
  beforeOrOnDate: "is on or before",
  afterDate: "is after",
  afterOrOnDate: "is on or after",
};

function filterLabel(filter: Filter, nameOf: (member: string) => string): string {
  if ("or" in filter) {
    return `(${filter.or.map((each) => filterLabel(each, nameOf)).join(", or ")})`;
  }
  if ("and" in filter) {
    return `(${filter.and.map((each) => filterLabel(each, nameOf)).join(" and ")})`;
  }
  const { member, operator, values = [] } = filter;
  const label = `${nameOf(member)} ${OPERATORS[operator]}`;
  const what = filterValues(operator, values);
  if (what.length === 0) {
    return label;
  }
  if (operator.startsWith("not") && what.length > 1) {
    return `(${what.map((value) => `${label} ${value}`).join(" and ")})`;
  }
  return `${label} ${what.join(" or ")}`;
}

function filterValues(operator: Operator, values: string[]): string[] {
  if (operator === "set" || operator === "notSet") {
    return [];
  }
  const [first, last] = values;
  if (
    (operator === "inDateRange" || operator === "notInDateRange") &&
    first !== undefined &&
    last !== undefined
  ) {
    return [rangeLabel([first, last])];
  }
  return values.map((value) => (value.trim() === "" ? "blank" : value));
}
