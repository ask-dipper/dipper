// The calendar cube every client's model has (docs/cube-conventions.md#calendar): one row per day,
// from SQL Cube runs in the warehouse, so it needs nothing from Pipelines or dbt. Cubes that count
// by day meet on it: each cube that declares its date joins it (calendar-join.ts), so a view over
// two of them reads both through one day, and people group by its fields, such as day of week.
// `pnpm client:new` writes it into a new client's repo, and the first cube whose date Dipper sets
// brings it into a model that lacks it, in the same commit. Nobody writes it by hand.
import type { Context } from "../command.ts";
import { repoText } from "../repo/files.ts";
import type { Located, ModelCube } from "../model/model.ts";
import { dayStartSql, type DayZone } from "./day-sql.ts";

/** Where the calendar cube goes. */
const CALENDAR_FILE = "model/cubes/calendar.yml";

/** The cube's name, which each dated cube's join names. */
export const CALENDAR = "calendar";

/** The calendar's hidden key: the day as a plain date, which a join matches by its raw column. */
export const DATE_KEY = "date_key";

/** What a commit's message says after its own change when the calendar cube went in with it. */
export const ADDED_CALENDAR = ", with the calendar cube";

/** Why cube.join.add and cube.join.remove leave a cube's join to the calendar alone. */
export const calendarJoinIsDippers = (cube: string): string =>
  `Dipper writes ${cube}'s join to the ${CALENDAR} cube itself, from the cube's date. Set the date with cube.change and date to add or rewrite the join, or give a null date to take it off.`;

/** The first and last day the calendar holds. */
const FIRST = "2000-01-01";
const LAST = "2049-12-31";

/** How many days the calendar holds, both ends counted. */
const DAYS = (Date.parse(LAST) - Date.parse(FIRST)) / 86_400_000 + 1;

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The calendar's rows in DuckDB's SQL. */
function duckdbSql(zone: DayZone): string {
  return `SELECT
  date_key,
  ${dayStartSql(DATE_KEY, zone)} AS day,
  dayname(date_key) AS day_of_week,
  isodow(date_key) AS day_of_week_number,
  day(date_key) AS day_of_month,
  dayofyear(date_key) AS day_of_year,
  month(date_key) AS month_number,
  isodow(date_key) IN (6, 7) AS is_weekend,
  ${dayStartSql("CAST(date_key - INTERVAL 1 YEAR AS DATE)", zone)} AS same_date_last_year,
  ${dayStartSql("CAST(date_key - INTERVAL 364 DAY AS DATE)", zone)} AS same_weekday_last_year
FROM (
  SELECT CAST(d AS DATE) AS date_key
  FROM generate_series(DATE '${FIRST}', DATE '${LAST}', INTERVAL 1 DAY) AS days(d)
) AS calendar_days`;
}

/** The calendar's rows in Snowflake's SQL, whose DAYNAME gives a short name. */
function snowflakeSql(zone: DayZone): string {
  const names = WEEKDAYS.map((name, index) => `${String(index + 1)}, '${name}'`).join(", ");
  return `SELECT
  date_key,
  ${dayStartSql(DATE_KEY, zone)} AS day,
  DECODE(DAYOFWEEKISO(date_key), ${names}) AS day_of_week,
  DAYOFWEEKISO(date_key) AS day_of_week_number,
  DAYOFMONTH(date_key) AS day_of_month,
  DAYOFYEAR(date_key) AS day_of_year,
  MONTH(date_key) AS month_number,
  DAYOFWEEKISO(date_key) IN (6, 7) AS is_weekend,
  ${dayStartSql("DATEADD(year, -1, date_key)", zone)} AS same_date_last_year,
  ${dayStartSql("DATEADD(day, -364, date_key)", zone)} AS same_weekday_last_year
FROM (
  SELECT DATEADD(day, ROW_NUMBER() OVER (ORDER BY SEQ4()) - 1, DATE '${FIRST}') AS date_key
  FROM TABLE(GENERATOR(ROWCOUNT => ${String(DAYS)}))
) AS calendar_days`;
}

/** The SQL the calendar cube reads: one row per day, in the warehouse's SQL. */
function calendarSql(zone: DayZone): string {
  return zone.warehouse === "snowflake" ? snowflakeSql(zone) : duckdbSql(zone);
}

const indented = (sql: string): string =>
  sql
    .split("\n")
    .map((line) => `      ${line}`)
    .join("\n");

/** The calendar's fields: its hidden key, then what people group and filter by. */
const DIMENSIONS = `    dimensions:
      - name: ${DATE_KEY}
        sql: ${DATE_KEY}
        type: time
        primary_key: true
        public: false
      - name: day
        title: Date
        description: The day, which the cubes that join the calendar are counted by.
        sql: day
        type: time
      - name: day_of_week
        title: Day of week
        description: The day's name, such as Monday.
        sql: day_of_week
        type: string
      - name: day_of_week_number
        title: Day of week number
        description: 1 for Monday through 7 for Sunday.
        sql: day_of_week_number
        type: number
      - name: day_of_month
        title: Day of month
        sql: day_of_month
        type: number
      - name: day_of_year
        title: Day of year
        sql: day_of_year
        type: number
      - name: month_number
        title: Month number
        description: 1 for January through 12 for December.
        sql: month_number
        type: number
      - name: is_weekend
        title: Weekend
        description: True on Saturday and Sunday.
        sql: is_weekend
        type: boolean
      - name: same_date_last_year
        title: Same date last year
        description: The same day of the month a year earlier.
        sql: same_date_last_year
        type: time
      - name: same_weekday_last_year
        title: Same weekday last year
        description: The day 364 days earlier, which falls on the same day of the week.
        sql: same_weekday_last_year
        type: time
`;

/** The calendar cube's file, for the client's reporting time zone and warehouse. */
export function calendarCubeText(zone: DayZone): string {
  return `# One row per day, ${FIRST} through ${LAST}. Each cube that declares its date joins it, so a
# view over two of them reads both by one day, and people group by its fields. Days begin in
# ${zone.timezone}. Added by Dipper, which also writes each cube's join to it: don't edit either.
cubes:
  - name: ${CALENDAR}
    title: Calendar
    description: One row per day, with the day of the week and the same day a year earlier.
    calendar: true
    sql: |-
${indented(calendarSql(zone))}
    meta: { made_in_dipper: true, date: day, reference: { id: calendar, version: 1 } }
${DIMENSIONS}`;
}

/** True for the calendar cube as Dipper writes it: it has the hidden key a join matches. */
export function isCalendar(cube: ModelCube): boolean {
  return (
    cube.name === CALENDAR &&
    (cube.dimensions ?? []).some(({ name, primary_key: key }) => name === DATE_KEY && key === true)
  );
}

/**
 * The calendar cube's file, to write in the same commit as a cube's join to it, or nothing when
 * the model has a cube by that name or a file where it would go.
 */
export async function withCalendarCube(
  context: Pick<Context, "repoDir" | "cube" | "timezone">,
  model: readonly Located[],
): Promise<{ readonly file: string; readonly text: string }[]> {
  const there = await repoText(context.repoDir, CALENDAR_FILE);
  if (there !== undefined || model.some(({ cube }) => cube.name === CALENDAR)) {
    return [];
  }
  const zone = { timezone: context.timezone, warehouse: context.cube.warehouse };
  return [{ file: CALENDAR_FILE, text: calendarCubeText(zone) }];
}
