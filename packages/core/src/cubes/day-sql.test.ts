import { describe, expect, it } from "bun:test";
import { runSqlOver } from "../derived/run-sql.ts";
import { isDateOnly, timeSqlOf } from "./day-sql.ts";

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
  const column = { name: "calendar_date", type: "date" };

  it.each(["America/Los_Angeles", "UTC", "Asia/Tokyo"])(
    "keeps every day on its own day in %s",
    async (zone) => {
      expect(await groupedByDay(timeSqlOf(column, { timezone: zone }), zone)).toEqual(DAYS);
    },
  );

  it("would land a day early west of UTC if read as the bare column", async () => {
    const days = await groupedByDay("calendar_date", "America/Los_Angeles");
    expect(days[0]).toBe("2026-03-06");
    expect(days.at(-1)).toBe("2026-12-31");
  });
});

const LA = { timezone: "America/Los_Angeles" };

describe("timeSqlOf", () => {
  it("reads a timestamp column as it is", () => {
    expect(timeSqlOf({ name: "ordered_at", type: "timestamp" }, LA)).toBe("ordered_at");
    expect(timeSqlOf({ name: "ordered_at" }, { ...LA, warehouse: "snowflake" })).toBe("ordered_at");
  });

  it("reads a date column as the instant its day began in the zone", () => {
    expect(timeSqlOf({ name: "calendar_date", type: "DATE" }, LA)).toBe(
      "timezone('America/Los_Angeles', calendar_date::TIMESTAMP)",
    );
  });

  // Cube's Snowflake session runs in UTC and reads a time with no zone as UTC (SnowflakeQuery and
  // SnowflakeDriver in Cube 1.8), so the day's start goes back to UTC with no zone.
  it("writes Snowflake's SQL for a client whose Cube reads Snowflake", () => {
    expect(
      timeSqlOf({ name: "calendar_date", type: "date" }, { ...LA, warehouse: "snowflake" }),
    ).toBe("CONVERT_TIMEZONE('America/Los_Angeles', 'UTC', calendar_date::TIMESTAMP_NTZ)");
  });

  it("tells a date from a timestamp by dbt's type alone", () => {
    expect(isDateOnly({ type: " date " })).toBe(true);
    expect(isDateOnly({ type: "datetime" })).toBe(false);
    expect(isDateOnly({ type: "timestamp with time zone" })).toBe(false);
    expect(isDateOnly({})).toBe(false);
  });
});
