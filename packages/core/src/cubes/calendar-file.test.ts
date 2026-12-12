import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { runSqlOver } from "../derived/run-sql.ts";
import { cubesIn } from "../model/model.ts";
import { CALENDAR_FILE, calendarCubeText, calendarSql, isCalendar } from "./calendar-file.ts";

const NEW_YORK = { timezone: "America/New_York" };

/** Rows of the calendar's DuckDB SQL, run by the DuckDB derived datasets use. */
async function rows(
  select: string,
  { where = "TRUE", zone = NEW_YORK } = {},
): Promise<Record<string, unknown>[]> {
  const result = await runSqlOver({
    sql: `SELECT ${select} FROM (${calendarSql(zone)}) AS calendar WHERE ${where} ORDER BY 1`,
    tables: [],
  });
  return result.rows;
}

describe("the calendar cube's file", () => {
  it("is one cube with a hidden key and the fields people group by", () => {
    const [{ cube } = { cube: undefined }] = cubesIn(CALENDAR_FILE, calendarCubeText(NEW_YORK));
    expect(cube?.name).toBe("calendar");
    expect(cube?.access_policy).toBeUndefined();
    expect(cube?.dimensions?.map(({ name }) => name)).toEqual([
      "date_key",
      "day",
      "day_of_week",
      "day_of_week_number",
      "day_of_month",
      "day_of_year",
      "month_number",
      "is_weekend",
      "same_date_last_year",
      "same_weekday_last_year",
    ]);
    expect(cube?.dimensions?.[0]).toMatchObject({ primary_key: true, public: false });
    expect(cube === undefined ? false : isCalendar(cube)).toBe(true);
    expect(calendarCubeText(NEW_YORK)).toContain("    calendar: true\n");
  });

  it("holds every day from 2000 through 2049 once", async () => {
    expect(
      await rows(
        "count(*)::INTEGER AS days, count(DISTINCT date_key)::INTEGER AS keys, strftime(min(date_key), '%Y-%m-%d') AS first, strftime(max(date_key), '%Y-%m-%d') AS last",
      ),
    ).toEqual([{ days: 18_263, keys: 18_263, first: "2000-01-01", last: "2049-12-31" }]);
  });

  it("says each day's place in its week, month, and year", async () => {
    expect(
      await rows(
        `day_of_week, day_of_week_number::INTEGER AS number, day_of_month::INTEGER AS of_month,
         day_of_year::INTEGER AS of_year, month_number::INTEGER AS month, is_weekend`,
        { where: "date_key = DATE '2026-03-08'" },
      ),
    ).toEqual([
      { day_of_week: "Sunday", number: 7, of_month: 8, of_year: 67, month: 3, is_weekend: true },
    ]);
  });

  // Cube groups a time by day with timezone(zone, value::timestamptz) (day-sql.test.ts).
  it.each(["America/Los_Angeles", "America/New_York", "UTC", "Asia/Tokyo"])(
    "keeps each day, and the days a year back, on their own days in %s",
    async (timezone) => {
      const local = (column: string) =>
        `strftime(timezone('${timezone}', ${column}::timestamptz), '%Y-%m-%d')`;
      expect(
        await rows(
          `${local("day")} AS day, ${local("same_date_last_year")} AS last_year,
           ${local("same_weekday_last_year")} AS last_weekday`,
          {
            where: "date_key IN (DATE '2024-02-29', DATE '2026-03-08', DATE '2026-11-01')",
            zone: { timezone },
          },
        ),
      ).toEqual([
        { day: "2024-02-29", last_year: "2023-02-28", last_weekday: "2023-03-02" },
        { day: "2026-03-08", last_year: "2025-03-08", last_weekday: "2025-03-09" },
        { day: "2026-11-01", last_year: "2025-11-01", last_weekday: "2025-11-02" },
      ]);
    },
  );

  it("writes Snowflake's SQL for a client whose Cube reads Snowflake", () => {
    const text = calendarCubeText({ ...NEW_YORK, warehouse: "snowflake" });
    expect(text).toContain("TABLE(GENERATOR(ROWCOUNT => 18263))");
    expect(text).toContain("CONVERT_TIMEZONE('America/New_York', 'UTC', date_key::TIMESTAMP_NTZ)");
    expect(text).not.toContain("generate_series");
    expect(cubesIn(CALENDAR_FILE, text)).toHaveLength(1);
  });

  it("is the file Acme's model holds", async () => {
    const acme = fileURLToPath(
      new URL(`../../../../fixtures/client/${CALENDAR_FILE}`, import.meta.url),
    );
    expect(await readFile(acme, "utf8")).toBe(calendarCubeText(NEW_YORK));
  });
});
