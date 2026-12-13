// `dipper validate` checks two ways a cube can put a row on the wrong day. A time dimension
// can read a plain date as midnight UTC, or the calendar join can use the wrong time zone
// (docs/cube-conventions.md#connection and #calendar).
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { Mart } from "../marts/dbt.ts";
import type { FileReport } from "../repo/files.ts";
import { readModel, type Located, type ModelCube } from "../model/model.ts";
import { columnsOf } from "../model/reads.ts";
import { CALENDAR } from "./calendar-file.ts";
import {
  calendarJoinOf,
  joinsCalendar,
  joinsAs,
  martsOrNone,
  type JoinSetting,
} from "./calendar-join.ts";
import { isDateOnly, timeSqlOf, type DayZone } from "./day-sql.ts";

/** Check January and July because midnight UTC can fall on the day before in just one season. */
export function behindUtc(timezone: string): boolean {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: timezone, day: "numeric" });
  return ["2026-01-01T00:00:00Z", "2026-07-01T00:00:00Z"].some(
    (instant) => format.format(new Date(instant)) !== "1",
  );
}

/** Warn when a time dimension reads a date column without converting it to local midnight. */
function dayShiftWarnings(cube: ModelCube, marts: readonly Mart[], zone: DayZone): string[] {
  const mart = columnsOf(cube, marts);
  return (cube.dimensions ?? []).flatMap(({ name, sql = "", type }) => {
    const read = sql.trim().replace(/^\{CUBE\}\./, "");
    const column = mart?.columns.find((each) => each.name === read);
    if (type !== "time" || column === undefined || !isDateOnly(column)) {
      return [];
    }
    return [
      `${cube.name}.${name} reads ${column.name}, a date, as midnight UTC, so in ${zone.timezone} each day lands on the day before. Make its sql ${timeSqlOf(column, zone)}.`,
    ];
  });
}

const Dated = Type.Object({ date: Type.String() });

/** Warn only when Dipper can write the missing or stale calendar join itself. */
function calendarJoinWarnings(cube: ModelCube, setting: JoinSetting): string[] {
  if (!Value.Check(Dated, cube.meta)) {
    return [];
  }
  const { date } = cube.meta;
  const { sql } = calendarJoinOf(cube, date, setting);
  if (sql === undefined || joinsAs(cube, sql)) {
    return [];
  }
  const fix = `Ask Dipper to set the cube's date again, which runs cube.change with ${JSON.stringify({ cube: cube.name, date })} and writes the join.`;
  return [
    !joinsCalendar(cube)
      ? `${cube.name} is counted by ${date} and has no join to the ${CALENDAR} cube, so a view can't read it by the calendar's day. ${fix}`
      : `${cube.name}'s join to the ${CALENDAR} cube isn't the one Dipper writes for ${date} in ${setting.zone.timezone}, so its rows may land on the wrong day. ${fix}`,
  ];
}

/** Group one check's warnings by model file, keeping the cubes in their original order. */
function warningsByFile(
  model: readonly Located[],
  check: (cube: ModelCube) => string[],
): FileReport[] {
  const byFile = new Map<string, string[]>();
  for (const { file, cube } of model) {
    const warnings = check(cube);
    if (warnings.length > 0) {
      byFile.set(file, [...(byFile.get(file) ?? []), ...warnings]);
    }
  }
  return [...byFile].map(([file, warnings]) => ({ file, problems: [], warnings }));
}

/** Report shifted time dimensions first, then missing or stale joins, even for the same file. */
export async function dateWarnings(repoDir: string, zone: DayZone): Promise<FileReport[]> {
  const checkDays = behindUtc(zone.timezone);
  let model: Located[];
  try {
    model = await readModel(repoDir);
  } catch (error) {
    // A model Dipper can't read has its own problems to report first.
    if (error instanceof CommandError) {
      return [];
    }
    throw error;
  }
  // Without dbt columns we can't identify a plain date. Calendar joins can still be checked
  // because Cube treats an unknown column as an instant.
  const marts = await martsOrNone(repoDir);
  const shifted =
    checkDays && marts.length > 0
      ? warningsByFile(model, (cube) => dayShiftWarnings(cube, marts, zone))
      : [];
  const setting = { model, marts, zone };
  const joins = warningsByFile(model, (cube) => calendarJoinWarnings(cube, setting));
  return [...shifted, ...joins];
}
