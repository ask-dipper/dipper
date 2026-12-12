import { describe, expect, it } from "bun:test";
import { runSqlOver } from "../derived/run-sql.ts";
import { timeSqlOf } from "./day-sql.ts";

// Days a shift shows on first: both daylight saving changes and the days around them, a month's
// end and the next month's start, a year's end, and a plain day.
const DAYS = [
  "2026-03-07",
  "2026-03-08",
  "2026-03-09",
  "2026-10-31",
  "2026-11-01",
  "2026-11-02",
  "2026-11-19",
  "2026-11-30",
  "2026-12-01",
  "2026-12-31",
  "2027-01-01",
];

/**
 * Each day as Cube's DuckDB driver groups the dimension's SQL by day in `zone`: it converts the
 * value with `timezone(zone, value::timestamptz)` (DuckDBQuery.convertTz in Cube 1.8) and
 * truncates it to the day. The DuckDB that derived datasets run in does the arithmetic.
 */
async function groupedByDay(sql: string, zone: string): Promise<string[]> {
  const values = DAYS.map((day) => `(DATE '${day}')`).join(", ");
  const result = await runSqlOver({
    sql: `SELECT strftime(date_trunc('day', timezone('${zone}', (${sql})::timestamptz)), '%Y-%m-%d') AS day
      FROM (VALUES ${values}) AS days(calendar_date) ORDER BY calendar_date`,
    tables: [],
  });
  return result.rows.map((row) => String(row["day"]));
}

describe("a time dimension on a date column", () => {
  const column = { name: "calendar_date", type: " DATE " };

  it.each(["America/Los_Angeles", "UTC", "Asia/Tokyo"])(
    "keeps every day on its own day in %s",
    async (zone) => {
      expect(await groupedByDay(timeSqlOf(column, { timezone: zone }), zone)).toEqual(DAYS);
    },
  );
});

it("keeps timestamps and untyped columns as instants", () => {
  const zone = { timezone: "America/Los_Angeles" };
  for (const type of ["timestamp", "timestamp with time zone", "datetime"]) {
    expect(timeSqlOf({ name: "ordered_at", type }, zone)).toBe("ordered_at");
  }
  expect(timeSqlOf({ name: "ordered_at" }, { ...zone, warehouse: "snowflake" })).toBe("ordered_at");
});
