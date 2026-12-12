// Weekly buckets for clients whose weeks don't start on Monday, Cube's default. Each needs a
// custom granularity named week_<day> on the time dimension (concept/datasets.md#dates).
import type { CubeQuery, QueryResult } from "../cube/schema.ts";
import { weekOrigin, type Weekday } from "../dates/calendar.ts";
import type { Grain } from "../dates/grain.ts";

type Granularity = NonNullable<NonNullable<CubeQuery["timeDimensions"]>[number]["granularity"]>;

const WEEKS: Readonly<Record<Weekday, Granularity>> = {
  monday: "week",
  tuesday: "week_tuesday",
  wednesday: "week_wednesday",
  thursday: "week_thursday",
  friday: "week_friday",
  saturday: "week_saturday",
  sunday: "week_sunday",
};

/** The granularity Cube needs for a dataset's bucket size. */
export function cubeGranularity(grain: Grain, weekStart: Weekday): Granularity {
  return grain === "week" ? WEEKS[weekStart] : grain;
}

/** The custom week a time dimension needs, or undefined for Monday weeks. */
export function customWeek(weekStart: Weekday): string | undefined {
  return weekStart === "monday" ? undefined : WEEKS[weekStart];
}

/** How to add the custom week to a time dimension in the Cube model. */
export function customWeekHint(weekStart: Weekday): string {
  return `granularities: [{ name: ${WEEKS[weekStart]}, interval: 1 week, origin: "${weekOrigin(weekStart)}" }]`;
}

/**
 * Names a custom week's column like Cube's own week, such as orders.ordered_at.week, so an app
 * reads the same columns whatever day the client's weeks start on.
 */
export function renameWeekColumn(
  result: QueryResult,
  dimension: string,
  weekStart: Weekday,
): QueryResult {
  const custom = customWeek(weekStart);
  if (custom === undefined) {
    return result;
  }
  const from = `${dimension}.${custom}`;
  if (!result.columns.some(({ name }) => name === from)) {
    return result;
  }
  const to = `${dimension}.week`;
  const rename = (name: string): string => (name === from ? to : name);
  return {
    ...result,
    columns: result.columns.map((column) => ({ ...column, name: rename(column.name) })),
    rows: result.rows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([name, value]) => [rename(name), value])),
    ),
  };
}
