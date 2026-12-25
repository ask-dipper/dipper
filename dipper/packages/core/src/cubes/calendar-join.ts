// A cube's join to the calendar cube (docs/cube-conventions.md#calendar), which Dipper writes from
// the cube's declared date and the client's reporting time zone, and nobody writes by hand. The
// join names the calendar's raw column, {calendar}.date_key: as a member, {calendar.date_key},
// Cube would wrap the key in its own time zone conversion, the join would match nothing, and a
// view through it would return no rows with no error.
//
// It has two forms. A date that is an instant becomes the client's local day the way Cube's own
// day grouping converts it, so the calendar never gives a second answer to which day a row is on.
// A date that dbt types as a plain day, as ad platforms report it, already is that day, and joins
// with no conversion.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readRelations, type Mart } from "../marts/dbt.ts";
import { sameColumn } from "../model/column-facts.ts";
import type { Located, ModelCube } from "../model/model.ts";
import { addJoin, dropJoin } from "../model/write.ts";
import { DATE_KEY, isCalendar, withCalendarCube } from "./calendar-file.ts";
import { CALENDAR } from "../cube/built-in.ts";
import { dayStartSql, isDateOnly, type DayZone } from "./day-sql.ts";
import { isColumnName } from "../model/names.ts";
import { columnsOf } from "../model/reads.ts";
import type { RepoFile } from "../repo/files.ts";

/** A cube's calendar join as Dipper would write it, or why it writes none. */
export type CalendarJoin =
  | { readonly sql: string; readonly reason?: undefined }
  | { readonly sql?: undefined; readonly reason: string };

/** What the join is worked out from. */
export interface JoinSetting {
  readonly model: readonly Pick<Located, "cube">[];
  readonly marts: readonly Mart[];
  readonly zone: DayZone;
}

/** The one column the date's SQL reads, and whether it holds a plain day. Undefined for other SQL. */
function columnOf(
  cube: ModelCube,
  date: string,
  { marts, zone }: JoinSetting,
): { readonly column: string; readonly day: boolean; readonly typed: boolean } | undefined {
  const dimension = (cube.dimensions ?? []).find(({ name }) => name === date);
  const sql = (dimension?.sql ?? "").trim();
  const columns = columnsOf(cube, marts)?.columns ?? [];
  const read = sql.replace(/^\{CUBE\}\./, "");
  if (isColumnName(read)) {
    const known = columns.find((each) => sameColumn(each.name, read));
    return {
      column: read,
      day: known !== undefined && isDateOnly(known),
      typed: known?.type !== undefined,
    };
  }
  // A date column as Dipper writes its time dimension: the instant its day began.
  const started = columns.find((each) => isDateOnly(each) && sql === dayStartSql(each.name, zone));
  return started && { column: started.name, day: true, typed: true };
}

/** The instant in `column` as the client's local day, as Cube's own day grouping converts it. */
function localDaySql(column: string, { timezone, warehouse }: DayZone): string {
  return warehouse === "snowflake"
    ? `CAST(CONVERT_TIMEZONE('${timezone}', ${column}::TIMESTAMP_TZ) AS DATE)`
    : `CAST(timezone('${timezone}', ${column}::TIMESTAMPTZ) AS DATE)`;
}

/**
 * The cube's join to the calendar on the time dimension `date`, or why Dipper writes none: the
 * model's calendar cube isn't Dipper's, the cube has no key, or the date's SQL is more than one
 * column.
 */
export function calendarJoinOf(cube: ModelCube, date: string, setting: JoinSetting): CalendarJoin {
  const calendar = setting.model.find(({ cube: each }) => each.name === CALENDAR)?.cube;
  if (cube.name === CALENDAR || (calendar !== undefined && !isCalendar(calendar))) {
    return {
      reason: `The model's ${CALENDAR} cube isn't the one Dipper writes, so ${cube.name} has no join to it.`,
    };
  }
  // Cube compiles no model in which a cube with a join has no key.
  if (!(cube.dimensions ?? []).some(({ primary_key: key }) => key === true)) {
    return {
      reason: `${cube.name} has no key, which Cube needs on a cube with a join, so Dipper wrote no join to the ${CALENDAR} cube. Give it a key with cube.change and primary_key, then give its date again.`,
    };
  }
  const read = columnOf(cube, date, setting);
  if (read === undefined) {
    return {
      reason: `${cube.name}.${date} reads more than one column of the cube's table, so Dipper can't tell its day and wrote no join to the calendar. Its metrics still count by ${date}.`,
    };
  }
  const own = `{CUBE}.${read.column}`;
  const day = read.day ? own : localDaySql(own, setting.zone);
  return { sql: `${day} = {${CALENDAR}}.${DATE_KEY}` };
}

/** The join the cube's file holds to the calendar now, when it has one. */
const joinIn = (cube: ModelCube) => (cube.joins ?? []).find(({ name }) => name === CALENDAR);

/** True when the cube's file holds a join to the calendar, whatever it reads. */
export const joinsCalendar = (cube: ModelCube): boolean => joinIn(cube) !== undefined;

/** True when the cube's join to the calendar reads `sql`, each row meeting one day. */
export const joinsAs = (cube: ModelCube, sql: string): boolean => {
  const there = joinIn(cube);
  return there?.sql === sql && there.relationship === "many_to_one";
};

/**
 * The cube's file with its calendar join as `sql`, or without one when `sql` is undefined. A join
 * that already reads so stays as it is written.
 */
function withCalendarJoin(text: string, cube: ModelCube, sql: string | undefined): string {
  const there = joinIn(cube);
  const without = there === undefined ? text : dropJoin(text, cube.name, CALENDAR);
  if (sql === undefined) {
    return without;
  }
  return joinsAs(cube, sql)
    ? text
    : addJoin(without, cube.name, { name: CALENDAR, sql, relationship: "many_to_one" });
}

/** The dbt project's marts, or none where the repo has no dbt project Dipper can read. */
export async function martsOrNone(repoDir: string): Promise<Mart[]> {
  try {
    return await readRelations(repoDir);
  } catch (error) {
    // Without a dbt project every date reads as an instant, which Cube's own grouping agrees with.
    if (error instanceof CommandError) {
      return [];
    }
    throw error;
  }
}

/** A cube's file once its date is set or taken off, with what goes beside it. */
export interface Dated {
  /** The cube's file with its calendar join written, rewritten, or removed. */
  readonly text: string;
  /** The calendar cube's file, when the model lacks it and the cube now joins it. */
  readonly beside: readonly RepoFile[];
  /** Whether the cube now joins the calendar. */
  readonly joined: boolean;
  /** Why Dipper wrote no join, when the cube has a date and no join. */
  readonly reason?: string;
  /** What to tell the person of the join it wrote: that it had to guess the column's type. */
  readonly guessed?: string;
}

/** Says that nothing tells a day from an instant in the date's column, so it was taken as an instant. */
function guessedType(cube: ModelCube, date: string, setting: JoinSetting) {
  const read = columnOf(cube, date, setting);
  return read === undefined || read.typed
    ? {}
    : {
        guessed: `Nobody has recorded the type of ${cube.name}'s column ${read.column}, so Dipper took it as a time. If it is a plain date, record type date with cube.review, then give the date again.`,
      };
}

/** What `datedCube` works from: the cube as its file's `text` has it, and its date or none. */
export interface DatedAsk {
  readonly text: string;
  readonly cube: ModelCube;
  readonly date: string | undefined;
  /** The model's cubes, without the cube when it isn't written yet. */
  readonly model: readonly Located[];
}

/**
 * The cube's file with its calendar join following its date: written for a date, removed with
 * none, and left alone where the model's calendar cube isn't Dipper's.
 */
export async function datedCube(
  context: Pick<Context, "repoDir" | "cube" | "timezone">,
  { text, cube, date, model }: DatedAsk,
): Promise<Dated> {
  const zone = { timezone: context.timezone, warehouse: context.cube.warehouse };
  // A join to a calendar cube that isn't Dipper's is the client's own, and stays.
  const ours = model.some(({ cube: each }) => isCalendar(each));
  const unjoined = ours ? withCalendarJoin(text, cube, undefined) : text;
  if (date === undefined) {
    return { text: unjoined, beside: [], joined: false };
  }
  const marts = await martsOrNone(context.repoDir);
  const join = calendarJoinOf(cube, date, { model, marts, zone });
  if (join.sql === undefined) {
    return { text: unjoined, beside: [], joined: false, reason: join.reason };
  }
  return {
    text: withCalendarJoin(text, cube, join.sql),
    beside: await withCalendarCube(context, model),
    joined: true,
    ...guessedType(cube, date, { model, marts, zone }),
  };
}
