import { describe, expect, it } from "bun:test";
import { runSqlOver } from "../derived/run-sql.ts";
import type { Mart } from "../marts/dbt.ts";
import { cubesIn, type ModelCube } from "../model/model.ts";
import { calendarCubeText, calendarSql } from "./calendar-file.ts";
import { calendarJoinOf, withCalendarJoin } from "./calendar-join.ts";

const LA = { timezone: "America/Los_Angeles" };
const SNOWFLAKE = { ...LA, warehouse: "snowflake" as const };

const MARTS: Mart[] = [
  {
    name: "fct_ads",
    file: "transform/models/marts.yml",
    layer: "mart",
    columns: [
      { name: "report_day", type: "date", unique: false, notNull: false },
      { name: "loaded_at", type: "timestamp", unique: false, notNull: false },
    ],
  },
];

const FILE = `cubes:
  - name: ads
    sql_table: marts.fct_ads
    meta: { date: reported }
    measures:
      - name: spend
        sql: spend
        type: sum
    dimensions:
      - name: ad_day_key
        sql: ad_day_key
        type: string
        primary_key: true
      - name: loaded_at
        sql: loaded_at
        type: time
      - name: reported
        sql: "{CUBE}.report_day"
        type: time
      - name: reported_start
        sql: timezone('America/Los_Angeles', report_day::TIMESTAMP)
        type: time
      - name: later
        sql: loaded_at + INTERVAL 1 DAY
        type: time
`;

const cubeIn = (text: string): ModelCube => {
  const [found] = cubesIn("model/cubes/ads.yml", text);
  if (found === undefined) {
    throw new Error("The file has no cube.");
  }
  return found.cube;
};

const ADS = cubeIn(FILE);
const [CALENDAR] = cubesIn("model/cubes/calendar.yml", calendarCubeText(LA));
const setting = (zone = LA) => ({ model: CALENDAR ? [CALENDAR] : [], marts: MARTS, zone });

describe("a cube's join to the calendar", () => {
  it("turns an instant into the client's local day as Cube groups it, on DuckDB", () => {
    expect(calendarJoinOf(ADS, "loaded_at", setting())).toEqual({
      sql: "CAST(timezone('America/Los_Angeles', {CUBE}.loaded_at::TIMESTAMPTZ) AS DATE) = {calendar}.date_key",
    });
  });

  it("turns an instant into the client's local day on Snowflake", () => {
    expect(calendarJoinOf(ADS, "loaded_at", setting(SNOWFLAKE))).toEqual({
      sql: "CAST(CONVERT_TIMEZONE('America/Los_Angeles', {CUBE}.loaded_at::TIMESTAMP_TZ) AS DATE) = {calendar}.date_key",
    });
  });

  it.each([
    ["DuckDB", LA, "reported"],
    ["DuckDB, read as its day's start", LA, "reported_start"],
    ["Snowflake", SNOWFLAKE, "reported"],
  ])("joins a plain day with no conversion on %s", (_name, zone, date) => {
    expect(calendarJoinOf(ADS, date, setting(zone))).toEqual({
      sql: "{CUBE}.report_day = {calendar}.date_key",
    });
  });

  it("never names the key as a member, which Cube would convert", () => {
    for (const date of ["loaded_at", "reported"]) {
      expect(calendarJoinOf(ADS, date, setting()).sql).not.toContain("{calendar.date_key}");
    }
  });

  it("reads a column dbt doesn't describe as an instant", () => {
    expect(calendarJoinOf(ADS, "loaded_at", { ...setting(), marts: [] }).sql).toContain(
      "{CUBE}.loaded_at::TIMESTAMPTZ",
    );
  });

  it("writes none for a date whose SQL is more than a column", () => {
    expect(calendarJoinOf(ADS, "later", setting()).reason).toContain(
      "ads.later reads more than one column",
    );
  });

  it("writes none for a cube with no key, which Cube won't compile with a join", () => {
    const keyless = cubeIn(FILE.replace("        primary_key: true\n", ""));
    expect(calendarJoinOf(keyless, "loaded_at", setting())).toEqual({
      reason:
        "ads has no key, which Cube needs on a cube with a join, so Dipper wrote no join to the calendar cube. Give it a key with cube.change and primary_key, then give its date again.",
    });
  });

  it("writes none to a calendar cube that isn't Dipper's", () => {
    const own = [{ cube: { name: "calendar", dimensions: [{ name: "day" }] } }];
    expect(calendarJoinOf(ADS, "reported", { ...setting(), model: own }).reason).toContain(
      "isn't the one Dipper writes",
    );
  });

  // Instants either side of midnight in Los Angeles, on a daylight saving change and off one.
  it("matches each instant to the day Cube groups it into", async () => {
    const instants = [
      "2026-03-08 07:59:59+00",
      "2026-03-08 08:00:00+00",
      "2026-11-02 07:59:59+00",
      "2026-11-02 08:00:00+00",
    ];
    const join = calendarJoinOf(ADS, "loaded_at", setting()).sql ?? "";
    const on = join.replaceAll("{CUBE}", "facts").replaceAll("{calendar}", "calendar");
    const result = await runSqlOver({
      sql: `SELECT strftime(calendar.date_key, '%Y-%m-%d') AS joined,
          strftime(date_trunc('day', timezone('America/Los_Angeles', facts.loaded_at::timestamptz)), '%Y-%m-%d') AS grouped
        FROM (VALUES ${instants.map((at) => `(TIMESTAMPTZ '${at}')`).join(", ")}) AS facts(loaded_at)
        LEFT JOIN (${calendarSql(LA)}) AS calendar ON ${on} ORDER BY facts.loaded_at`,
      tables: [],
    });
    expect(result.rows.map((row) => row["joined"])).toEqual([
      "2026-03-07",
      "2026-03-08",
      "2026-11-01",
      "2026-11-02",
    ]);
    expect(result.rows.every((row) => row["joined"] === row["grouped"])).toBe(true);
  });
});

describe("withCalendarJoin", () => {
  const sql = "{CUBE}.report_day = {calendar}.date_key";

  it("adds the join, leaves one that already reads so, rewrites another, and removes it", () => {
    const joined = withCalendarJoin(FILE, ADS, sql);
    expect(cubeIn(joined).joins).toEqual([{ name: "calendar", sql, relationship: "many_to_one" }]);
    expect(withCalendarJoin(joined, cubeIn(joined), sql)).toBe(joined);
    const other = withCalendarJoin(
      joined,
      cubeIn(joined),
      "{CUBE}.loaded_at = {calendar}.date_key",
    );
    expect(cubeIn(other).joins).toEqual([
      {
        name: "calendar",
        sql: "{CUBE}.loaded_at = {calendar}.date_key",
        relationship: "many_to_one",
      },
    ]);
    expect(withCalendarJoin(joined, cubeIn(joined), undefined)).toBe(FILE);
    expect(withCalendarJoin(FILE, ADS, undefined)).toBe(FILE);
  });
});
