// `dipper validate` on each cube's join to the calendar cube (docs/cube-conventions.md#calendar):
// a cube that declares its date and has no join, or one that isn't what Dipper writes for that
// date and the client's time zone, such as after the zone changed. A view can't read the first
// through the calendar, and the second may put rows on the wrong day. It warns only where Dipper
// would write a join, and names the cube.change call that writes it.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { FileReport } from "../repo/files.ts";
import { readModel, type Located } from "../model/model.ts";
import { CALENDAR } from "./calendar-file.ts";
import {
  calendarJoinOf,
  joinsCalendar,
  joinsAs,
  martsOrNone,
  type JoinSetting,
} from "./calendar-join.ts";
import type { DayZone } from "./day-sql.ts";

const Dated = Type.Object({ date: Type.String() });

/** The warning for a cube whose date Dipper would join to the calendar another way, or none. */
function cubeWarnings({ cube }: Located, setting: JoinSetting): string[] {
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

/** One report per model file with a dated cube whose calendar join is missing or stale. */
export async function calendarWarnings(repoDir: string, zone: DayZone): Promise<FileReport[]> {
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
  const setting = { model, marts: await martsOrNone(repoDir), zone };
  const byFile = new Map<string, string[]>();
  for (const located of model) {
    const found = cubeWarnings(located, setting);
    if (found.length > 0) {
      byFile.set(located.file, [...(byFile.get(located.file) ?? []), ...found]);
    }
  }
  return [...byFile].map(([file, warnings]) => ({ file, problems: [], warnings }));
}
